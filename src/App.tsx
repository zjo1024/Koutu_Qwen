import { useState, useRef, useCallback, useEffect } from 'react';
import { runGraphCut, SegmentationResult } from './lib/graphcut';

type Tool = 'foreground' | 'background' | 'eraser';
type ViewMode = 'edit' | 'result' | 'compare';

export default function App() {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<Tool>('foreground');
  const [brushSize, setBrushSize] = useState(15);
  const [isProcessing, setIsProcessing] = useState(false);
  const [result, setResult] = useState<SegmentationResult | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('edit');
  const [progress, setProgress] = useState('');
  const [markCount, setMarkCount] = useState(0);
  const [comparePos, setComparePos] = useState(50);
  const [showEdges, setShowEdges] = useState(false);
  
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const resultCanvasRef = useRef<HTMLCanvasElement>(null);
  const compareCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const marksRef = useRef<Uint8Array | null>(null);
  const undoStackRef = useRef<Uint8Array[]>([]);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const [displayScale, setDisplayScale] = useState(1);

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
        setViewMode('edit');
        setMarkCount(0);
        marksRef.current = new Uint8Array(w * h);
        undoStackRef.current = [];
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

  // Save undo state before drawing
  const saveUndoState = useCallback(() => {
    if (!marksRef.current) return;
    const copy = new Uint8Array(marksRef.current);
    undoStackRef.current.push(copy);
    if (undoStackRef.current.length > 20) {
      undoStackRef.current.shift();
    }
  }, []);

  // Undo last mark
  const undo = useCallback(() => {
    if (undoStackRef.current.length === 0 || !marksRef.current) return;
    const prev = undoStackRef.current.pop()!;
    marksRef.current.set(prev);
    drawOverlay();
  }, []);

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
        overlayData.data[idx + 3] = 130;
      } else if (marks[i] === 2) {
        overlayData.data[idx] = 220;
        overlayData.data[idx + 1] = 0;
        overlayData.data[idx + 2] = 0;
        overlayData.data[idx + 3] = 130;
      }
    }
    
    ctx.putImageData(overlayData, 0, 0);
    
    let count = 0;
    for (let i = 0; i < marks.length; i++) {
      if (marks[i] !== 0) count++;
    }
    setMarkCount(count);
  }, [canvasSize]);

  // Draw segmentation result
  const drawResult = useCallback((segResult: SegmentationResult, edges: boolean = false) => {
    if (!resultCanvasRef.current || !imageDataRef.current) return;
    
    const canvas = resultCanvasRef.current;
    const ctx = canvas.getContext('2d')!;
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    
    const imgData = imageDataRef.current.data;
    const resultData = ctx.createImageData(canvasSize.width, canvasSize.height);
    const w = canvasSize.width;
    const h = canvasSize.height;
    
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      if (segResult.mask[i] === 0) {
        // Foreground - show original color
        resultData.data[idx] = imgData[idx];
        resultData.data[idx + 1] = imgData[idx + 1];
        resultData.data[idx + 2] = imgData[idx + 2];
        resultData.data[idx + 3] = 255;
      } else {
        // Background - checkerboard
        const checkerSize = 8;
        const cx = Math.floor((i % w) / checkerSize);
        const cy = Math.floor(Math.floor(i / w) / checkerSize);
        const isLight = (cx + cy) % 2 === 0;
        
        resultData.data[idx] = isLight ? 220 : 180;
        resultData.data[idx + 1] = isLight ? 220 : 180;
        resultData.data[idx + 2] = isLight ? 220 : 180;
        resultData.data[idx + 3] = 255;
      }
    }
    
    // Draw edges if requested
    if (edges) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          const current = segResult.mask[i];
          
          // Check if this is a boundary pixel
          const isEdge = 
            segResult.mask[i - 1] !== current ||
            segResult.mask[i + 1] !== current ||
            segResult.mask[i - w] !== current ||
            segResult.mask[i + w] !== current;
          
          if (isEdge) {
            const idx = i * 4;
            resultData.data[idx] = 255;
            resultData.data[idx + 1] = 100;
            resultData.data[idx + 2] = 50;
            resultData.data[idx + 3] = 255;
          }
        }
      }
    }
    
    ctx.putImageData(resultData, 0, 0);
  }, [canvasSize]);

  // Draw comparison view
  const drawCompare = useCallback((segResult: SegmentationResult, pos: number) => {
    if (!compareCanvasRef.current || !imageDataRef.current) return;
    
    const canvas = compareCanvasRef.current;
    const ctx = canvas.getContext('2d')!;
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    
    const imgData = imageDataRef.current.data;
    const resultData = ctx.createImageData(canvasSize.width, canvasSize.height);
    const w = canvasSize.width;
    const h = canvasSize.height;
    const splitX = Math.floor(w * pos / 100);
    
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const idx = i * 4;
        
        if (x < splitX) {
          // Left side: original
          resultData.data[idx] = imgData[idx];
          resultData.data[idx + 1] = imgData[idx + 1];
          resultData.data[idx + 2] = imgData[idx + 2];
          resultData.data[idx + 3] = 255;
        } else {
          // Right side: result
          if (segResult.mask[i] === 0) {
            resultData.data[idx] = imgData[idx];
            resultData.data[idx + 1] = imgData[idx + 1];
            resultData.data[idx + 2] = imgData[idx + 2];
            resultData.data[idx + 3] = 255;
          } else {
            const checkerSize = 8;
            const cx = Math.floor(x / checkerSize);
            const cy = Math.floor(y / checkerSize);
            const isLight = (cx + cy) % 2 === 0;
            resultData.data[idx] = isLight ? 220 : 180;
            resultData.data[idx + 1] = isLight ? 220 : 180;
            resultData.data[idx + 2] = isLight ? 220 : 180;
            resultData.data[idx + 3] = 255;
          }
        }
      }
    }
    
    // Draw split line
    for (let y = 0; y < h; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = splitX + dx;
        if (px >= 0 && px < w) {
          const idx = (y * w + px) * 4;
          resultData.data[idx] = 255;
          resultData.data[idx + 1] = 255;
          resultData.data[idx + 2] = 255;
          resultData.data[idx + 3] = 200;
        }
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
    if (viewMode !== 'edit' || isProcessing) return;
    isDrawingRef.current = true;
    saveUndoState();
    const { x, y } = getCanvasCoords(e);
    lastPointRef.current = { x, y };
    drawMark(x, y);
  }, [getCanvasCoords, drawMark, viewMode, isProcessing, saveUndoState]);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    // Update cursor position for brush indicator
    if (canvasContainerRef.current) {
      const rect = canvasContainerRef.current.getBoundingClientRect();
      setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    
    if (!isDrawingRef.current || viewMode !== 'edit' || isProcessing) return;
    const { x, y } = getCanvasCoords(e);
    if (lastPointRef.current) {
      interpolateAndDraw(lastPointRef.current.x, lastPointRef.current.y, x, y);
    }
    lastPointRef.current = { x, y };
  }, [getCanvasCoords, interpolateAndDraw, viewMode, isProcessing]);

  const handleMouseUp = useCallback(() => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  }, []);

  const handleMouseLeave = useCallback(() => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
    setCursorPos(null);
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
      
      setProgress('正在构建图结构（像素→节点，颜色差异→边权）...');
      await new Promise(resolve => setTimeout(resolve, 50));
      
      setProgress('正在执行最大流/最小割算法...');
      await new Promise(resolve => setTimeout(resolve, 50));
      
      const segResult = runGraphCut(imgData, w, h, marks, brushSize);
      
      setResult(segResult);
      setViewMode('result');
      setProgress('');
      
      drawResult(segResult, showEdges);
    } catch (err) {
      console.error('Segmentation error:', err);
      setProgress('处理出错，请重试');
    }
    
    setIsProcessing(false);
  }, [canvasSize, brushSize, drawResult, showEdges]);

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
    link.download = 'graphcut-result.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  }, [result, canvasSize]);

  // Reset and edit again
  const resetResult = useCallback(() => {
    setViewMode('edit');
    setResult(null);
  }, []);

  // Clear all marks
  const clearMarks = useCallback(() => {
    if (marksRef.current) {
      saveUndoState();
      marksRef.current.fill(0);
      drawOverlay();
    }
  }, [drawOverlay, saveUndoState]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isProcessing) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;
      
      if (e.key === 'f' || e.key === 'F') setTool('foreground');
      else if (e.key === 'b' || e.key === 'B') setTool('background');
      else if (e.key === 'e' || e.key === 'E') setTool('eraser');
      else if (e.key === '[') setBrushSize(s => Math.max(3, s - 3));
      else if (e.key === ']') setBrushSize(s => Math.min(50, s + 3));
      else if (e.key === 'Enter' && viewMode === 'edit' && image) runSegmentation();
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isProcessing, viewMode, image, runSegmentation, undo]);

  // Update result display when showEdges changes
  useEffect(() => {
    if (result && viewMode === 'result') {
      drawResult(result, showEdges);
    }
  }, [showEdges, result, viewMode, drawResult]);

  // Update compare view when comparePos changes
  useEffect(() => {
    if (result && viewMode === 'compare') {
      drawCompare(result, comparePos);
    }
  }, [comparePos, result, viewMode, drawCompare]);

  // Handle compare slider drag
  const handleCompareMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    setComparePos(pos);
  }, []);

  const handleCompareClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    setComparePos(pos);
  }, []);

  // Calculate display scale for brush cursor using ResizeObserver
  useEffect(() => {
    if (!canvasRef.current || canvasSize.width === 0) return;
    const canvasEl = canvasRef.current;
    
    const updateScale = () => {
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width > 0) {
        setDisplayScale(rect.width / canvasSize.width);
      }
    };
    
    updateScale();
    
    const observer = new ResizeObserver(updateScale);
    observer.observe(canvasEl);
    
    return () => observer.disconnect();
  }, [canvasSize, viewMode]);

  const toolColor = tool === 'foreground' ? '#22c55e' : tool === 'background' ? '#ef4444' : '#a3a3a3';

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-900 to-slate-900">
      {/* Header */}
      <header className="border-b border-white/10 backdrop-blur-sm bg-white/5">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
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
          
          {/* View mode tabs (when result exists) */}
          {result && (
            <div className="flex gap-1 bg-white/5 rounded-xl p-1 border border-white/10">
              <button
                onClick={() => setViewMode('result')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === 'result' ? 'bg-violet-500/30 text-violet-200' : 'text-white/50 hover:text-white/80'
                }`}
              >
                结果
              </button>
              <button
                onClick={() => setViewMode('compare')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === 'compare' ? 'bg-violet-500/30 text-violet-200' : 'text-white/50 hover:text-white/80'
                }`}
              >
                对比
              </button>
              <button
                onClick={() => setViewMode('edit')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                  viewMode === 'edit' ? 'bg-violet-500/30 text-violet-200' : 'text-white/50 hover:text-white/80'
                }`}
              >
                编辑
              </button>
            </div>
          )}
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
            {image && viewMode === 'edit' && (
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
                  
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={undo}
                      disabled={undoStackRef.current.length === 0}
                      className="py-2 px-3 rounded-xl bg-white/5 text-white/60 text-sm hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                    >
                      ↩️ 撤销
                    </button>
                    <button
                      onClick={clearMarks}
                      className="py-2 px-3 rounded-xl bg-white/5 text-white/60 text-sm hover:bg-red-500/10 hover:text-red-300 transition-all"
                    >
                      🗑️ 清除
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Result actions */}
            {result && viewMode !== 'edit' && (
              <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 border border-white/10 space-y-2">
                <h3 className="text-sm font-semibold text-white/80 mb-3 flex items-center gap-2">
                  <span className="w-5 h-5 rounded-md bg-emerald-500/20 flex items-center justify-center text-xs">✅</span>
                  结果操作
                </h3>
                
                <button
                  onClick={downloadResult}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-semibold hover:from-emerald-500 hover:to-teal-500 transition-all shadow-lg shadow-emerald-500/25 active:scale-[0.98]"
                >
                  💾 下载透明PNG
                </button>
                
                <button
                  onClick={() => setViewMode('edit')}
                  className="w-full py-3 px-4 rounded-xl bg-white/10 text-white font-semibold hover:bg-white/20 transition-all active:scale-[0.98]"
                >
                  ✏️ 继续编辑标记
                </button>
                
                <div className="flex items-center gap-2 pt-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showEdges}
                      onChange={(e) => setShowEdges(e.target.checked)}
                      className="accent-violet-500"
                    />
                    <span className="text-xs text-white/60">显示分割边缘</span>
                  </label>
                </div>
              </div>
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
                  <span><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">⌘Z</kbd> 撤销</span>
                  <span><kbd className="px-1 py-0.5 bg-white/10 rounded text-white/50">Enter</kbd> 执行</span>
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
                
                {/* Compare slider label */}
                {viewMode === 'compare' && (
                  <div className="mb-2 flex items-center justify-between text-xs text-white/40">
                    <span className="px-2 py-1 rounded bg-white/5">原图</span>
                    <span>拖动滑块对比 ← →</span>
                    <span className="px-2 py-1 rounded bg-white/5">抠图结果</span>
                  </div>
                )}
                
                {/* Canvas container */}
                <div 
                  ref={canvasContainerRef}
                  className={`flex-1 flex items-center justify-center overflow-auto rounded-xl relative ${
                    viewMode === 'compare' ? 'cursor-col-resize' : 'bg-[repeating-conic-gradient(#1a1a2e_0%_25%,#16162a_0%_50%)] bg-[length:20px_20px]'
                  }`}
                  onMouseMove={viewMode === 'compare' ? handleCompareMove : (e) => {
                    if (viewMode !== 'edit' || isProcessing) { setCursorPos(null); return; }
                    const rect = canvasContainerRef.current?.getBoundingClientRect();
                    if (rect) {
                      setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                    }
                  }}
                  onMouseDown={viewMode === 'compare' ? handleCompareClick : undefined}
                  onMouseLeave={() => { setCursorPos(null); }}
                >
                  <div className="relative inline-block">
                    {/* Base image canvas */}
                    <canvas
                      ref={canvasRef}
                      className="rounded-lg"
                      style={{ 
                        maxWidth: '100%', 
                        maxHeight: '580px',
                        display: viewMode === 'edit' ? 'block' : 'none'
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
                        display: viewMode === 'edit' ? 'block' : 'none'
                      }}
                      onMouseDown={handleMouseDown}
                      onMouseMove={handleMouseMove}
                      onMouseUp={handleMouseUp}
                      onMouseLeave={handleMouseLeave}
                    />
                    
                    {/* Result canvas */}
                    <canvas
                      ref={resultCanvasRef}
                      className="rounded-lg"
                      style={{ 
                        maxWidth: '100%', 
                        maxHeight: '580px',
                        display: viewMode === 'result' ? 'block' : 'none'
                      }}
                    />
                    
                    {/* Compare canvas */}
                    <canvas
                      ref={compareCanvasRef}
                      className="rounded-lg"
                      style={{ 
                        maxWidth: '100%', 
                        maxHeight: '580px',
                        display: viewMode === 'compare' ? 'block' : 'none'
                      }}
                    />
                    
                    {/* Brush cursor indicator */}
                    {viewMode === 'edit' && !isProcessing && cursorPos && (
                      <div
                        className="absolute pointer-events-none rounded-full border-2 mix-blend-screen"
                        style={{
                          width: `${brushSize * displayScale}px`,
                          height: `${brushSize * displayScale}px`,
                          left: `${cursorPos.x}px`,
                          top: `${cursorPos.y}px`,
                          transform: 'translate(-50%, -50%)',
                          borderColor: toolColor,
                          backgroundColor: `${toolColor}20`,
                          boxShadow: `0 0 4px ${toolColor}40`,
                        }}
                      />
                    )}
                    
                    {/* Compare slider handle */}
                    {viewMode === 'compare' && (
                      <div
                        className="absolute top-0 bottom-0 pointer-events-none"
                        style={{ left: `${comparePos}%`, transform: 'translateX(-50%)' }}
                      >
                        <div className="w-0.5 h-full bg-white/80 shadow-lg" />
                        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white shadow-lg flex items-center justify-center">
                          <svg className="w-4 h-4 text-gray-700" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l4-4 4 4m0 6l-4 4-4-4" />
                          </svg>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Status bar */}
                <div className="mt-3 flex items-center justify-between text-xs text-white/40 px-1">
                  <span>📐 {canvasSize.width} × {canvasSize.height}px</span>
                  <span>
                    {viewMode === 'edit' && (
                      <span>已标记 {markCount.toLocaleString()} 个像素</span>
                    )}
                    {viewMode === 'result' && (
                      <span className="text-emerald-400">✅ 分割完成 {showEdges ? '(显示边缘)' : ''}</span>
                    )}
                    {viewMode === 'compare' && (
                      <span>对比位置: {Math.round(comparePos)}%</span>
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
