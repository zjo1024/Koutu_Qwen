/**
 * Max-Flow / Min-Cut implementation optimized for image segmentation
 * Uses flat arrays for performance with large graphs
 * Based on Edmonds-Karp (BFS-based augmenting paths)
 */

export interface FlowGraph {
  numNodes: number;
  source: number;
  sink: number;
  // Flat array representation for edges
  // edge[i] = { to, capacity, flow, rev }
  head: Int32Array;    // head[u] = index of first edge from u
  next: Int32Array;    // next[e] = index of next edge from same node
  to: Int32Array;      // to[e] = destination of edge e
  cap: Float64Array;   // cap[e] = residual capacity of edge e
  edgeCount: number;
}

const MAX_EDGES = 2000000; // Pre-allocate for up to 2M edges

export function createGraph(numPixels: number): FlowGraph {
  const numNodes = numPixels + 2;
  const source = numPixels;
  const sink = numPixels + 1;
  
  return {
    numNodes,
    source,
    sink,
    head: new Int32Array(numNodes).fill(-1),
    next: new Int32Array(MAX_EDGES).fill(-1),
    to: new Int32Array(MAX_EDGES),
    cap: new Float64Array(MAX_EDGES),
    edgeCount: 0,
  };
}

function addDirectedEdge(graph: FlowGraph, from: number, toNode: number, capacity: number): void {
  const e = graph.edgeCount;
  graph.to[e] = toNode;
  graph.cap[e] = capacity;
  graph.next[e] = graph.head[from];
  graph.head[from] = e;
  graph.edgeCount++;
}

export function addEdge(graph: FlowGraph, from: number, to: number, capacity: number, revCapacity: number = 0): void {
  // Forward edge
  const e1 = graph.edgeCount;
  graph.to[e1] = to;
  graph.cap[e1] = capacity;
  graph.next[e1] = graph.head[from];
  graph.head[from] = e1;
  
  // Reverse edge
  const e2 = graph.edgeCount + 1;
  graph.to[e2] = from;
  graph.cap[e2] = revCapacity;
  graph.next[e2] = graph.head[to];
  graph.head[to] = e2;
  
  graph.edgeCount += 2;
}

/**
 * BFS to find shortest augmenting path (Edmonds-Karp)
 * Returns bottleneck capacity or 0 if no path exists
 */
function bfs(graph: FlowGraph, parent: Int32Array, parentEdge: Int32Array): number {
  const { source, sink, numNodes, head, next, to, cap } = graph;
  
  const visited = new Uint8Array(numNodes);
  const queue = new Int32Array(numNodes);
  let qHead = 0, qTail = 0;
  
  queue[qTail++] = source;
  visited[source] = 1;
  parent[source] = -1;
  
  while (qHead < qTail) {
    const u = queue[qHead++];
    
    for (let e = head[u]; e !== -1; e = next[e]) {
      const v = to[e];
      if (!visited[v] && cap[e] > 1e-6) {
        visited[v] = 1;
        parent[v] = u;
        parentEdge[v] = e;
        
        if (v === sink) {
          // Find bottleneck
          let bottleneck = Infinity;
          let node = sink;
          while (parent[node] !== -1) {
            const eIdx = parentEdge[node];
            if (cap[eIdx] < bottleneck) bottleneck = cap[eIdx];
            node = parent[node];
          }
          return bottleneck;
        }
        
        queue[qTail++] = v;
      }
    }
  }
  
  return 0;
}

/**
 * Compute max flow using Edmonds-Karp algorithm
 */
export function computeMaxFlow(graph: FlowGraph): number {
  const { source, sink, numNodes, head, next, to, cap } = graph;
  let totalFlow = 0;
  
  const parent = new Int32Array(numNodes);
  const parentEdge = new Int32Array(numNodes);
  
  while (true) {
    const bottleneck = bfs(graph, parent, parentEdge);
    if (bottleneck <= 0 || bottleneck === Infinity) break;
    
    // Update residual capacities along the path
    let node = sink;
    while (parent[node] !== -1) {
      const e = parentEdge[node];
      cap[e] -= bottleneck;      // Reduce forward capacity
      cap[e ^ 1] += bottleneck;  // Increase reverse capacity (e^1 is the paired reverse edge)
      node = parent[node];
    }
    
    totalFlow += bottleneck;
  }
  
  return totalFlow;
}

/**
 * Get the min-cut segmentation result
 * BFS from source in residual graph to find source-side nodes
 * Returns: 0 = source side (foreground), 1 = sink side (background)
 */
export function getMinCut(graph: FlowGraph, numPixels: number): Uint8Array {
  const { source, numNodes, head, next, to, cap } = graph;
  const result = new Uint8Array(numPixels);
  
  const visited = new Uint8Array(numNodes);
  const queue = new Int32Array(numNodes);
  let qHead = 0, qTail = 0;
  
  queue[qTail++] = source;
  visited[source] = 1;
  
  while (qHead < qTail) {
    const u = queue[qHead++];
    
    for (let e = head[u]; e !== -1; e = next[e]) {
      const v = to[e];
      if (!visited[v] && cap[e] > 1e-6) {
        visited[v] = 1;
        queue[qTail++] = v;
      }
    }
  }
  
  // Nodes reachable from source in residual graph = foreground (0)
  // Others = background (1)
  for (let i = 0; i < numPixels; i++) {
    result[i] = visited[i] ? 0 : 1;
  }
  
  return result;
}
