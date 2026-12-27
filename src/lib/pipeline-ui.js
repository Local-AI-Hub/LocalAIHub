import pipelineShared from '../../electron/shared/pipelineSchema.cjs';

const {
  AUDIO_WORKFLOW_TOOL_IDS,
  IMAGE_WORKFLOW_TOOL_IDS,
  IMAGE_TRANSFORM_TOOL_IDS,
  VIDEO_WORKFLOW_TOOL_IDS,
  GRAPH_WORKFLOW_TOOL_IDS,
  COLLECTION_MAP_MAPPING_OPTIONS,
  NODE_TYPE_LIST,
  PIPELINE_PORT_KIND_LABELS,
  SUPPORTED_PORT_KINDS,
  WHISPER_MODELS,
  analyzePipeline,
  buildContextMaps,
  createNode,
  getNodeTypeDefinition,
  getPipelineNodePorts,
  trimPreviewText,
} = pipelineShared;

export const PIPELINE_NODE_WIDTH = 272;
export const PIPELINE_NODE_HEADER_HEIGHT = 73;
export const PIPELINE_PORT_ROW_HEIGHT = 36;
export const PIPELINE_PORT_SECTION_TOP_PADDING = 16;
export const PIPELINE_PORT_SECTION_OFFSET = PIPELINE_NODE_HEADER_HEIGHT + PIPELINE_PORT_SECTION_TOP_PADDING;
export const PIPELINE_PORT_DOT_CENTER_X_OFFSET = 29;
export const PIPELINE_NODE_MIN_HEIGHT = 168;

const NODE_PALETTE_CATEGORY_ORDER = [
  'Inputs',
  'Planning',
  'AI Steps',
  'Flow',
  'Deterministic Media Operations',
  '3D Studio',
  'Outputs',
];

export function buildPipelineDisplayContext({ graphWorkflowPresets, hardware, manifests, providers, tools }) {
  return buildContextMaps({
    graphWorkflowPresets,
    hardware,
    providers,
    toolCatalog: manifests,
    tools,
  });
}

export function analyzePipelineDraft(pipeline, context) {
  return analyzePipeline(pipeline, context);
}

export function getPipelineNodeDefinition(type) {
  return getNodeTypeDefinition(type);
}

export function getNodePaletteGroups() {
  const groups = {};
  for (const nodeType of NODE_TYPE_LIST) {
    if (!groups[nodeType.category]) {
      groups[nodeType.category] = [];
    }

    groups[nodeType.category].push(nodeType);
  }

  return Object.entries(groups)
    .map(([label, entries]) => ({
      entries,
      label,
    }))
    .sort((left, right) => {
      const leftIndex = NODE_PALETTE_CATEGORY_ORDER.indexOf(left.label);
      const rightIndex = NODE_PALETTE_CATEGORY_ORDER.indexOf(right.label);
      const safeLeftIndex = leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex;
      const safeRightIndex = rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex;
      return safeLeftIndex === safeRightIndex ? left.label.localeCompare(right.label) : safeLeftIndex - safeRightIndex;
    });
}

export function createPositionedNode(type, existingNodes = [], measured = new Map()) {
  const node=createNode(type,{position:{x:120,y:120}});
  const gap=40;
  const height=n=>Math.max(getNodeCardHeight(n)+112,measured.get(n.id)?.height||0);
  const width=n=>Math.max(PIPELINE_NODE_WIDTH,measured.get(n.id)?.width||0);
  const rows=[120,...existingNodes.map(n=>n.position.y+height(n)+gap)].sort((a,b)=>a-b);
  for(const y of rows)for(const x of [120,120+PIPELINE_NODE_WIDTH+48]){
    if(existingNodes.every(n=>x>=n.position.x+width(n)+gap||x+width(node)+gap<=n.position.x||
        y>=n.position.y+height(n)+gap||y+height(node)+gap<=n.position.y)){
      return {...node,position:{x,y}};
    }
  }
  return node;
}

export function getNodePortCenter(node, direction, portIndex) {
  const rowCount = Math.max(getPipelineNodePorts(node, 'input').length, getPipelineNodePorts(node, 'output').length, 1);
  const baseY = node.position.y + PIPELINE_PORT_SECTION_OFFSET;
  const safeIndex = Number.isFinite(portIndex) ? portIndex : 0;
  return {
    rowCount,
    x: direction === 'input' ? node.position.x + PIPELINE_PORT_DOT_CENTER_X_OFFSET : node.position.x + PIPELINE_NODE_WIDTH - PIPELINE_PORT_DOT_CENTER_X_OFFSET,
    y: baseY + safeIndex * PIPELINE_PORT_ROW_HEIGHT + PIPELINE_PORT_ROW_HEIGHT / 2,
  };
}

export function getNodeCardHeight(node) {
  const portCount = Math.max(getPipelineNodePorts(node, 'input').length, getPipelineNodePorts(node, 'output').length, 1);
  return Math.max(PIPELINE_NODE_MIN_HEIGHT, PIPELINE_PORT_SECTION_OFFSET + portCount * PIPELINE_PORT_ROW_HEIGHT + 56);
}

export function toneToClassName(tone) {
  if (tone === 'good') {
    return 'border-emerald-400/30 bg-emerald-400/10 text-emerald-100';
  }

  if (tone === 'info') {
    return 'border-cyan-400/30 bg-cyan-400/10 text-cyan-100';
  }

  if (tone === 'warn') {
    return 'border-amber-400/30 bg-amber-400/10 text-amber-100';
  }

  if (tone === 'danger' || tone === 'error') {
    return 'border-rose-400/30 bg-rose-400/10 text-rose-100';
  }

  return 'border-white/10 bg-white/5 text-slate-300';
}

export function runStatusClassName(status) {
  if (status === 'completed') {
    return 'border-emerald-400/30 bg-emerald-400/12 text-emerald-100';
  }

  if (status === 'running') {
    return 'border-cyan-400/30 bg-cyan-400/12 text-cyan-100';
  }

  if (status === 'paused') {
    return 'border-violet-400/30 bg-violet-400/12 text-violet-100';
  }

  if (status === 'failed') {
    return 'border-rose-400/30 bg-rose-400/12 text-rose-100';
  }

  if (status === 'cancelled' || status === 'skipped') {
    return 'border-amber-400/30 bg-amber-400/12 text-amber-100';
  }

  return 'border-white/10 bg-white/5 text-slate-300';
}

export function summarizePreview(value, limit = 160) {
  return trimPreviewText(value, limit);
}

export { AUDIO_WORKFLOW_TOOL_IDS, COLLECTION_MAP_MAPPING_OPTIONS, GRAPH_WORKFLOW_TOOL_IDS, IMAGE_TRANSFORM_TOOL_IDS, IMAGE_WORKFLOW_TOOL_IDS, VIDEO_WORKFLOW_TOOL_IDS, PIPELINE_PORT_KIND_LABELS, SUPPORTED_PORT_KINDS, WHISPER_MODELS };
