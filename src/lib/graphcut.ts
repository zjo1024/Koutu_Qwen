/**
 * Graph Cut for Image Segmentation
 * Based on the GrabCut algorithm approach
 * 
 * Builds a graph where:
 * - Each pixel is a node
 * - Adjacent pixels are connected with edges weighted by color similarity
 * - Source node (foreground) and Sink node (background) are connected to pixels
 *   based on user markings and color models
 * 
 * For performance, processes at reduced resolution and upsamples the result.
 */

import { createGraph, addEdge, computeMaxFlow, getMinCut } from './maxflow';

export interface SegmentationResult {
  mask: Uint8Array; // 0 = foreground, 1 = background
  width: number;
  height: number;
}

/**
 * Compute color distance between two pixels
 */
function colorDistSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Downsample image data and marks
 */
function downsample(
  imageData: Uint8ClampedArray,
  marks: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  scale: number
): { data: Uint8ClampedArray; marks: Uint8Array; width: number; height: number } {
  const w = Math.max(1, Math.floor(srcWidth * scale));
  const h = Math.max(1, Math.floor(srcHeight * scale));
  const data = new Uint8ClampedArray(w * h * 4);
  const newMarks = new Uint8Array(w * h);
  
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const srcX = Math.min(srcWidth - 1, Math.floor(x / scale));
      const srcY = Math.min(srcHeight - 1, Math.floor(y / scale));
      const srcIdx = (srcY * srcWidth + srcX) * 4;
      const dstIdx = (y * w + x) * 4;
      
      data[dstIdx] = imageData[srcIdx];
      data[dstIdx + 1] = imageData[srcIdx + 1];
      data[dstIdx + 2] = imageData[srcIdx + 2];
      data[dstIdx + 3] = 255;
      
      // For marks, use the dominant mark in the source block
      const blockMarks = [0, 0, 0]; // count of unknown, fg, bg
      const blockSize = Math.max(1, Math.ceil(1 / scale));
      for (let by = 0; by < blockSize; by++) {
        for (let bx = 0; bx < blockSize; bx++) {
          const sx = Math.min(srcWidth - 1, srcX + bx);
          const sy = Math.min(srcHeight - 1, srcY + by);
          const m = marks[sy * srcWidth + sx];
          blockMarks[m]++;
        }
      }
      
      if (blockMarks[1] > 0 && blockMarks[1] >= blockMarks[2]) {
        newMarks[y * w + x] = 1;
      } else if (blockMarks[2] > 0) {
        newMarks[y * w + x] = 2;
      }
    }
  }
  
  return { data, marks: newMarks, width: w, height: h };
}

/**
 * Upsample mask to original resolution
 */
function upsampleMask(
  mask: Uint8Array,
  smallWidth: number,
  smallHeight: number,
  targetWidth: number,
  targetHeight: number
): Uint8Array {
  const result = new Uint8Array(targetWidth * targetHeight);
  const scaleX = smallWidth / targetWidth;
  const scaleY = smallHeight / targetHeight;
  
  for (let y = 0; y < targetHeight; y++) {
    for (let x = 0; x < targetWidth; x++) {
      const srcX = Math.min(smallWidth - 1, Math.floor(x * scaleX));
      const srcY = Math.min(smallHeight - 1, Math.floor(y * scaleY));
      result[y * targetWidth + x] = mask[srcY * smallWidth + srcX];
    }
  }
  
  return result;
}

/**
 * Compute mean color of marked pixels
 */
function computeMeanColor(
  imageData: Uint8ClampedArray,
  marks: Uint8Array,
  markValue: number,
  width: number,
  height: number
): { r: number; g: number; b: number; count: number } {
  let r = 0, g = 0, b = 0, count = 0;
  
  for (let i = 0; i < width * height; i++) {
    if (marks[i] === markValue) {
      const idx = i * 4;
      r += imageData[idx];
      g += imageData[idx + 1];
      b += imageData[idx + 2];
      count++;
    }
  }
  
  if (count === 0) return { r: 128, g: 128, b: 128, count: 0 };
  return { r: r / count, g: g / count, b: b / count, count };
}

/**
 * Get 4-connected neighbors
 */
function getNeighbors(x: number, y: number, width: number, height: number): number[] {
  const neighbors: number[] = [];
  if (x > 0) neighbors.push(y * width + (x - 1));
  if (x < width - 1) neighbors.push(y * width + (x + 1));
  if (y > 0) neighbors.push((y - 1) * width + x);
  if (y < height - 1) neighbors.push((y + 1) * width + x);
  return neighbors;
}

/**
 * Run Graph Cut segmentation on image data
 * Processes at reduced resolution for performance, then upsamples
 */
export function runGraphCut(
  imageData: Uint8ClampedArray,
  width: number,
  height: number,
  userMarks: Uint8Array,
  _brushSize: number = 5
): SegmentationResult {
  // Determine processing scale based on image size
  const totalPixels = width * height;
  let scale: number;
  if (totalPixels > 200000) {
    scale = 0.2; // ~200x200 for large images
  } else if (totalPixels > 50000) {
    scale = 0.35;
  } else if (totalPixels > 10000) {
    scale = 0.5;
  } else {
    scale = 1.0;
  }
  
  // Downsample
  const { data: procData, marks: procMarks, width: procW, height: procH } = 
    downsample(imageData, userMarks, width, height, scale);
  
  const numPixels = procW * procH;
  const graph = createGraph(numPixels);
  
  // Parameters
  const SIGMA_SQ = 2500; // Color similarity sigma squared (50^2)
  const LAMBDA = 30; // Boundary weight
  const HARD_CONSTRAINT = 100000;
  
  // Compute mean colors
  const fgMean = computeMeanColor(procData, procMarks, 1, procW, procH);
  const bgMean = computeMeanColor(procData, procMarks, 2, procW, procH);
  const hasFg = fgMean.count > 0;
  const hasBg = bgMean.count > 0;
  
  // Build the graph
  for (let y = 0; y < procH; y++) {
    for (let x = 0; x < procW; x++) {
      const idx = y * procW + x;
      const pixelIdx = idx * 4;
      
      const r = procData[pixelIdx];
      const g = procData[pixelIdx + 1];
      const b = procData[pixelIdx + 2];
      
      // Region costs (data term)
      let sourceWeight = 0;
      let sinkWeight = 0;
      
      if (procMarks[idx] === 1) {
        sourceWeight = HARD_CONSTRAINT;
        sinkWeight = 0;
      } else if (procMarks[idx] === 2) {
        sourceWeight = 0;
        sinkWeight = HARD_CONSTRAINT;
      } else {
        if (hasFg && hasBg) {
          const fgDistSq = colorDistSq(r, g, b, fgMean.r, fgMean.g, fgMean.b);
          const bgDistSq = colorDistSq(r, g, b, bgMean.r, bgMean.g, bgMean.b);
          
          sourceWeight = Math.exp(-fgDistSq / (2 * SIGMA_SQ)) * LAMBDA;
          sinkWeight = Math.exp(-bgDistSq / (2 * SIGMA_SQ)) * LAMBDA;
          
          // Add minimum to avoid zero weights
          sourceWeight = Math.max(sourceWeight, 0.1);
          sinkWeight = Math.max(sinkWeight, 0.1);
        } else if (hasFg) {
          const fgDistSq = colorDistSq(r, g, b, fgMean.r, fgMean.g, fgMean.b);
          sourceWeight = Math.exp(-fgDistSq / (2 * SIGMA_SQ)) * LAMBDA + 0.1;
          sinkWeight = LAMBDA * 0.3;
        } else if (hasBg) {
          const bgDistSq = colorDistSq(r, g, b, bgMean.r, bgMean.g, bgMean.b);
          sinkWeight = Math.exp(-bgDistSq / (2 * SIGMA_SQ)) * LAMBDA + 0.1;
          sourceWeight = LAMBDA * 0.3;
        } else {
          sourceWeight = LAMBDA * 0.5;
          sinkWeight = LAMBDA * 0.5;
        }
      }
      
      addEdge(graph, graph.source, idx, sourceWeight, 0);
      addEdge(graph, idx, graph.sink, sinkWeight, 0);
      
      // Boundary costs (smoothness term)
      const neighbors = getNeighbors(x, y, procW, procH);
      
      for (const nIdx of neighbors) {
        if (nIdx > idx) { // Only add edge once
          const nPixelIdx = nIdx * 4;
          const nr = procData[nPixelIdx];
          const ng = procData[nPixelIdx + 1];
          const nb = procData[nPixelIdx + 2];
          
          const cDistSq = colorDistSq(r, g, b, nr, ng, nb);
          const weight = Math.exp(-cDistSq / (2 * SIGMA_SQ)) * LAMBDA;
          
          addEdge(graph, idx, nIdx, weight, weight);
        }
      }
    }
  }
  
  // Compute max flow (min cut)
  computeMaxFlow(graph);
  
  // Get segmentation result at reduced resolution
  const smallMask = getMinCut(graph, numPixels);
  
  // Upsample to original resolution
  const fullMask = upsampleMask(smallMask, procW, procH, width, height);
  
  return { mask: fullMask, width, height };
}
