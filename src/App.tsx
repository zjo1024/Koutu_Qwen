import { useState, useRef, useCallback, useEffect } from 'react';
import { runGraphCut, SegmentationResult } from './lib/graphcut';

type Tool = 'foreground' | 'background' | 'eraser';

export default function App() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<Tool>('foreground');
  const [brushSize, setBrushSize] = useState(15);
  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<SegmentationResult | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [progress, setProgress] = useState('');
  const [markCount, setMarkCount] = useState(0);
  
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const resultCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const marksRef = useRef<Uint8Array | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Handle image upload
  const handleImageUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 500;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          const scale = maxDim / Math.max(w, h);
          w = Math.floor(w * scale);
          h = Math.floor(h * scale);
        }
        
        setCanvasSize({ width: w, height: h });
        setImage(img);
        setResult(null);
        setShowResult(false);
        setMarkCount(0);
        marksRef.current = new Uint8Array(w * h);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  }, []);

  // Draw image on canvas
  useEffect(() => {
    if (!image || !canvasRef.current) return;
    
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d')!;
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    ctx.drawImage(image, 0, 0, canvasSize.width, canvasSize.height);
    imageDataRef.current = ctx.getImageData(0, 0, canvasSize.width, canvasSize.height);
    
    if (overlayCanvasRef.current) {
      overlayCanvasRef.current.width = canvasSize.width;
      overlayCanvasRef.current.height = canvasSize.height;
    }
  }, [image, canvasSize]);

  // Draw marks overlay
  const drawOverlay = useCallback(() => {
    if (!overlayCanvasRef.current || !marksRef.current) return;
    const ctx = overlayCanvasRef.current.getContext('2d')!;
    const w = canvasSize.width;
    const h = canvasSize.height;
    
    ctx.clearRect(0, 0, w, h);
    
    const marks = marksRef.current;
    const overlayData = ctx.createImageData(w, h);
    
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      if (marks[i] === 1) {
        overlayData.data[idx] = 0;
        overlayData.data[idx + 1] = 200;
        overlayData.data[idx + 2] = 0;
        overlayData.data[idx + 3] = 120;
      } else if (marks[i] === 2) {
        overlayData.data[idx] = 220;
        overlayData.data[idx + 1] = 0;
        overlayData.data[idx + 2] = 0;
        overlayData.data[idx + 3] = 120;
      }
    }
    
    ctx.putImageData(overlayData, 0, 0);
    
    // Update mark count
    let count = 0;
    for (let i = 0; i < marks.length; i++) {
      if (marks[i] !== 0) count++;
    }
    setMarkCount(count);
  }, [canvasSize]);

  // Draw segmentation result
  const drawResult = useCallback((segResult: SegmentationResult) => {
    if (!resultCanvasRef.current || !imageDataRef.current) return;
    
    const canvas = resultCanvasRef.current;
    const ctx = canvas.getContext('2d')!;
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    
    const imgData = imageDataRef.current.data;
    const resultData = ctx.createImageData(canvasSize.width, canvasSize.height);
    
    for (let i = 0; i < canvasSize.width * canvasSize.height; i++) {
      const idx = i * 4;
      if (segResult.mask[i] === 0) {
        resultData.data[idx] = imgData[idx];
        resultData.data[idx + 1] = imgData[idx + 1];
        resultData.data[idx + 2] = imgData[idx + 2];
        resultData.data[idx + 3] = 255;
      } else {
        const checkerSize = 8;
        const cx = Math.floor((i % canvasSize.width) / checkerSize);
        const cy = Math.floor(Math.floor(i / canvasSize.width) / checkerSize);
        const isLight = (cx + cy) % 2 === 0;
        
        resultData.data[idx] = isLight ? 220 : 180;
        resultData.data[idx + 1] = isLight ? 220 : 180;
        resultData.data[idx + 2] = isLight ? 220 : 180;
        resultData.data[idx + 3] = 255;
      }
    }
    
    ctx.putImageData(resultData, 0, 0);
  }, [canvasSize]);

  // Get canvas coordinates from mouse event
  const getCanvasCoords = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: Math.floor((e.clientX - rect.left) * scaleX),
      y: Math.floor((e.clientY - rect.top) * scaleY),
    };
  }, []);

  // Draw brush mark
  const drawMark = useCallback((x: number, y: number) => {
    if (!marksRef.current) return;
    const w = canvasSize.width;
    const h = canvasSize.height;
    const marks = marksRef.current;
    const radius = Math.floor(brushSize / 2);
    
    const markValue = tool === 'foreground' ? 1 : tool === 'background' ? 2 : 0;
    
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            const idx = ny * w + nx;
            if (tool === 'eraser') {
              marks[idx] = 0;
            } else {
              marks[idx] = markValue;
            }
          }
        }
      }
    }
    
    drawOverlay();
  }, [tool, brushSize, canvasSize, drawOverlay]);

  // Interpolate between two points
  const interpolateAndDraw = useCallback((x0: number, y0: number, x1: number, y1: number) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.max(1, Math.floor(dist / Math.max(1, brushSize / 4)));
    
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = Math.round(x0 + dx * t);
      const y = Math.round(y0 + dy * t);
      drawMark(x, y);
    }
  }, [drawMark, brushSize]);

  // Mouse handlers
  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (showResult || isProcessing) return;
    isDrawingRef.current = true;
    const { x, y } = getCanvasCoords(e);
    lastPointRef.current = { x, y };
    drawMark(x, y);
  }, [getCanvasCoords, drawMark, showResult, isProcessing]);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || showResult || isProcessing) return;
    const { x, y } = getCanvasCoords(e);
    if (lastPointRef.current) {
      interpolateAndDraw(lastPointRef.current.x, lastPointRef.current.y, x, y);
    }
    lastPointRef.current = { x, y };
  }, [getCanvasCoords, interpolateAndDraw, showResult, isProcessing]);

  const handleMouseUp = useCallback(() => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  }, []);

  // Run segmentation
  const runSegmentation = useCallback(async () => {
    if (!imageDataRef.current || !marksRef.current) return;
    
    setIsProcessing(true);
    setProgress('正在准备图像数据...');
    
    await new Promise(resolve => setTimeout(resolve, 50));
    
    try {
      const w = canvasSize.width;
      const h = canvasSize.height;
      const imgData = imageDataRef.current.data;
      const marks = marksRef.current;
      
      setProgress('正在构建图结构...');
      await new Promise(resolve => setTimeout(resolve, 50));
      
      setProgress('正在执行图论切割算法（最大流/最小割）...');
      await new Promise(resolve => setTimeout(resolve, 50));
      
      const segResult = runGraphCut(imgData, w, h, marks, brushSize);
      
      setResult(segResult);
      setShowResult(true);
      setProgress('');
      
      drawResult(segResult);
    } catch (err) {
      console.error('Segmentation error:', err);
      setProgress('处理出错，请重试');
    }
    
    setIsProcessing(false);
  }, [canvasSize, brushSize, drawResult]);

  // Download result
  const downloadResult = useCallback(() => {
    if (!result || !imageDataRef.current) return;
    
    const canvas = document.createElement('canvas');
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    const ctx = canvas.getContext('2d')!;
    
    const imgData = imageDataRef.current.data;
    const resultData = ctx.createImageData(canvasSize.width, canvasSize.height);
    
    for (let i = 0; i < canvasSize.width * canvasSize.height; i++) {
      const idx = i * 4;
      if (result.mask[i] === 0) {
        resultData.data[idx] = imgData[idx];
        resultData.data[idx + 1] = imgData[idx + 1];
        resultData.data[idx + 2] = imgData[idx + 2];
        resultData.data[idx + 3] = 255;
      } else {
        resultData.data[idx] = 0;
        resultData.data[idx + 1] = 0;
        resultData.data[idx + 2] = 0;
        resultData.data[idx + 3] = 0;
      }
    }
    
    ctx.putImageData(resultData, 0, 0);
    
    const link = document.createElement('a');
    link.download = 'cutout.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  }, [result, canvasSize]);

  // Reset and edit again
  const resetResult = useCallback(() => {
    setShowResult(false);
    setResult(null);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isProcessing) return;
      if (e.key === 'f' || e.key === 'F') setTool('foreground');
      else if (e.key === 'b' || e.key === 'B') setTool('background');
      else if (e.key === 'e' || e.key === 'E') setTool('eraser');
      else if (e.key === '[') setBrushSize(s => Math.max(3, s - 3));
      else if (e.key === ']') setBrushSize(s => Math.min(50, s + 3));
      else if (e.key === 'Enter' && !showResult && image) runSegmentation();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isProcessing, showResult, image, runSegmentation]);

  // Clear all marks
  const clearMarks = useCallback(() => {
    if (marksRef.current) {
      marksRef.current.fill(0);
      drawOverlay();
    }
  }, [drawOverlay]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-900 to-slate-900">
      {/* Header */}
      <header className="border-b border-white/10 backdrop-blur-sm bg-white/5">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-pink-500 flex items-center justify-center shadow-lg shadow-violet-500/30">
            <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Graph Cut 智能抠图</h1>
            <p className="text-xs text-white/50">基于图论最小割算法 · Max-Flow / Min-Cut</p>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
          {/* Sidebar */}
          <div className="space-y-4">
            {/* Upload */}
            <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 border border-white/10">
              <h3 className="text-sm font-semibold text-white/80 mb-3 flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-blue-500/20 flex items-center justify-center text-xs">📁</span>
                上传图片
              </h3>
              <label className="block w-full cursor-pointer">
                <div className="border-2 border-dashed border-white/20 rounded-xl p-4 text-center hover:border-violet-400/50 hover:bg-violet-500/5 transition-all">
                  <svg className="w-8 h-8 mx-auto mb-2 text-white/30" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                  </svg>
                  <p className="text-white/60 text-sm">点击选择图片</p>
                  <p className="text-white/40 text-xs mt-1">JPG / PNG / WebP</p>
                </div>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                />
              </label>
            </div>

            {/* Tools */}
            {image && (
              <>
                <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 border border-white/10">
                  <h3 className="text-sm font-semibold text-white/80 mb-3 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-green-500/20 flex items-center justify-center text-xs">🖌️</span>
                    标记工具
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => setTool('foreground')}
                      className={`p-3 rounded-xl text-center transition-all ${
                        tool === 'foreground'
                          ? 'bg-green-500/20 border-2 border-green-400 shadow-lg shadow-green-500/10'
                          : 'bg-white/5 border-2 border-transparent text-white/60 hover:bg-white/10'
                      }`}
                    >
                      <div className="w-6 h-6 rounded-full bg-green-500 mx-auto mb-1 shadow-md shadow-green-500/50" />
                      <span className="text-xs text-green-300">前景</span>
                    </button>
                    <button
                      onClick={() => setTool('background')}
                      className={`p-3 rounded-xl text-center transition-all ${
                        tool === 'background'
                          ? 'bg-red-500/20 border-2 border-red-400 shadow-lg shadow-red-500/10'
                          : 'bg-white/5 border-2 border-transparent text-white/60 hover:bg-white/10'
                      }`}
                    >
                      <div className="w-6 h-6 rounded-full bg-red-500 mx-auto mb-1 shadow-md shadow-red-500/50" />
                      <span className="text-xs text-red-300">背景</span>
                    </button>
                    <button
                      onClick={() => setTool('eraser')}
                      className={`p-3 rounded-xl text-center transition-all ${
                        tool === 'eraser'
                          ? 'bg-yellow-500/20 border-2 border-yellow-400 shadow-lg shadow-yellow-500/10'
                          : 'bg-white/5 border-2 border-transparent text-white/60 hover:bg-white/10'
                      }`}
                    >
                      <div className="w-6 h-6 rounded-full bg-gray-400 mx-auto mb-1" />
                      <span className="text-xs text-yellow-300">橡皮</span>
                    </button>
                  </div>
                </div>

                {/* Brush Size */}
                <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 border border-white/10">
                  <h3 className="text-sm font-semibold text-white/80 mb-3 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-purple-500/20 flex items-center justify-center text-xs">⭕</span>
                    画笔大小: {brushSize}px
                  </h3>
                  <input
                    type="range"
                    min="3"
                    max="50"
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="w-full accent-violet-500"
                  />
                  <div className="flex justify-between text-xs text-white/30 mt-1">
                    <span>精细</span>
                    <span>粗糙</span>
                  </div>
                </div>

                {/* Actions */}
                <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 border border-white/10 space-y-2">
                  <h3 className="text-sm font-semibold text-white/80 mb-3 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-pink-500/20 flex items-center justify-center text-xs">⚡</span>
                    操作
                  </h3>
                  
                  {!showResult ? (
                    <button
                      onClick={runSegmentation}
                      disabled={isProcessing}
                      className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-violet-600 to-pink-600 text-white font-semibold hover:from-violet-500 hover:to-pink-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-lg shadow-violet-500/25 active:scale-[0.98]"
                    >
                      {isProcessing ? (
                        <span className="flex items-center justify-center gap-2">
                          <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                          </svg>
                          计算中...
                        </span>
                      ) : '🚀 执行抠图'}
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={downloadResult}
                        className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-semibold hover:from-emerald-500 hover:to-teal-500 transition-all shadow-lg shadow-emerald-500/25 active:scale-[0.98]"
                      >
                        💾 下载透明PNG
                      </button>
                      <button
                        onClick={resetResult}
                        className="w-full py-3 px-4 rounded-xl bg-white/10 text-white font-semibold hover:bg-white/20 transition-all active:scale-[0.98]"
                      >
                        ✏️ 继续编辑标记
                      </button>
                    </>
                  )}
                  
                  {!showResult && (
                    <button
                      onClick={clearMarks}
                      className="w-full py-2 px-4 rounded-xl bg-white/5 text-white/60 text-sm hover:bg-red-500/10 hover:text-red-300 transition-all"
                    >
                      🗑️ 清除所有标记
                    </button>
                  )}
                </div>
              </>
            )}

            {/* Instructions */}
            <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 border border-white/10">
              <h3 className="text-sm font-semibold text-white/80 mb-3 flex items-center gap-2">
                <span className="w-5 h-5 rounded-md bg-amber-500/20 flex items-center justify-center text-xs">📖</span>
                使用说明
              </h3>
              <ol className="text-xs text-white/50 space-y-2 list-decimal list-inside">
                <li>上传需要抠图的图片</li>
                <li>用 <span className="text-green-400 font-medium">绿色画笔</span> 涂抹前景物体</li>
                <li>用 <span className="text-red-400 font-medium">红色画笔</span> 涂抹背景区域</li>
                <li>点击「执行抠图」运行图论切割算法</li>
                <li>查看结果，可下载透明背景PNG</li>
              </ol>
              <div className="mt-3 p-3 rounded-xl bg-gradient-to-r from-violet-500/10 to-pink-500/10 border border-violet-500/20">
                <p className="text-xs text-violet-300/80 leading-relaxed">
                  <strong>算法原理：</strong>将每个像素视为图中的节点，相邻像素间连边（权重由颜色相似度决定），
                  添加源点S(前景)和汇点T(背景)。通过求解最大流/最小割找到最优分割边界。
                </p>
              </div>
              <div className="mt-3 space-y-1">
                <p className="text-xs text-white/40 font-medium">⌨️ 快捷键：</p>
                <div className="grid grid-cols-2 gap-1 text-xs text-white/30">
                  <span><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">F</kbd> 前景</span>
                  <span><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">B</kbd> 背景</span>
                  <span><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">E</kbd> 橡皮</span>
                  <span><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">[ ]</kbd> 画笔大小</span>
                  <span className="col-span-2"><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">Enter</kbd> 执行抠图</span>
                </div>
              </div>
            </div>
          </div>

          {/* Main Canvas Area */}
          <div className="bg-white/5 backdrop-blur-sm rounded-2xl border border-white/10 p-4 min-h-[500px] flex flex-col">
            {!image ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <div className="w-28 h-28 mx-auto mb-4 rounded-full bg-gradient-to-br from-white/5 to-white/10 flex items-center justify-center border border-white/10">
                    <svg className="w-14 h-14 text-white/20" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                  </div>
                  <p className="text-white/40 text-lg font-medium">上传一张图片开始抠图</p>
                  <p className="text-white/20 text-sm mt-2">支持 JPG、PNG、WebP 格式</p>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col">
                {/* Progress */}
                {isProcessing && (
                  <div className="mb-3 p-3 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center gap-3">
                    <div className="w-5 h-5 border-2 border-violet-400 border-t-transparent rounded-full animate-spin" />
                    <span className="text-sm text-violet-300">{progress}</span>
                  </div>
                )}
                
                {/* Canvas container */}
                <div 
                  ref={containerRef}
                  className="flex-1 flex items-center justify-center overflow-auto bg-[repeating-conic-gradient(#1a1a2e_0%_25%,#16162a_0%_50%)] bg-[length:20px_20px] rounded-xl relative"
                  onMouseMove={(e) => {
                    if (showResult || isProcessing) { setCursorPos(null); return; }
                    const rect = containerRef.current?.getBoundingClientRect();
                    if (rect) {
                      setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                    }
                  }}
                  onMouseLeave={() => setCursorPos(null)}
                >
                  <div className="relative inline-block">
                    {/* Base image canvas */}
                    <canvas
                      ref={canvasRef}
                      className="rounded-lg"
                      style={{ 
                        maxWidth: '100%', 
                        maxHeight: '580px',
                        display: showResult ? 'none' : 'block'
                      }}
                    />
                    
                    {/* Overlay canvas for marks */}
                    <canvas
                      ref={overlayCanvasRef}
                      className="absolute top-0 left-0 rounded-lg"
                      style={{ 
                        maxWidth: '100%',
                        maxHeight: '580px',
                        cursor: 'none',
                        display: showResult ? 'none' : 'block'
                      }}
                      onMouseDown={handleMouseDown}
                      onMouseMove={handleMouseMove}
                      onMouseUp={handleMouseUp}
                      onMouseLeave={handleMouseUp}
                    />
                    
                    {/* Result canvas */}
                    <canvas
                      ref={resultCanvasRef}
                      className="rounded-lg"
                      style={{ 
                        maxWidth: '100%', 
                        maxHeight: '580px',
                        display: showResult ? 'block' : 'none'
                      }}
                    />
                    
                    {/* Brush cursor indicator */}
                    {!showResult && !isProcessing && cursorPos && (
                      <div
                        className="absolute pointer-events-none rounded-full border-2"
                        style={{
                          width: `${brushSize * (containerRef.current ? (containerRef.current.querySelector('canvas')?.getBoundingClientRect().width || 1) / canvasSize.width : 1)}px`,
                          height: `${brushSize * (containerRef.current ? (containerRef.current.querySelector('canvas')?.getBoundingClientRect().width || 1) / canvasSize.width : 1)}px`,
                          left: `${cursorPos.x}px`,
                          top: `${cursorPos.y}px`,
                          transform: 'translate(-50%, -50%)',
                          borderColor: tool === 'foreground' ? '#22c55e' : tool === 'background' ? '#ef4444' : '#a3a3a3',
                          backgroundColor: tool === 'foreground' ? 'rgba(34,197,94,0.15)' : tool === 'background' ? 'rgba(239,68,68,0.15)' : 'rgba(163,163,163,0.15)',
                        }}
                      />
                    )}
                  </div>
                </div>

                {/* Status bar */}
                <div className="mt-3 flex items-center justify-between text-xs text-white/40 px-1">
                  <span>📐 {canvasSize.width} × {canvasSize.height}px</span>
                  <span>
                    {showResult ? (
                      <span className="text-emerald-400">✅ 分割完成</span>
                    ) : (
                      <span>已标记 {markCount.toLocaleString()} 个像素</span>
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
