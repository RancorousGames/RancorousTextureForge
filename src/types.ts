export const VIRTUAL_MAIN_ATLAS_ID = 'virtual-main-atlas';

export const initialPackerMapping: ChannelMapping = {
  r: { asset: null, sourceChannel: 'r' },
  g: { asset: null, sourceChannel: 'r' },
  b: { asset: null, sourceChannel: 'r' },
  a: { asset: null, sourceChannel: 'r' },
};

export const initialPBRSet: PBRSet = {
  baseColor: { asset: null, active: true },
  normal: { asset: null, active: true },
  orm: { asset: null, active: true },
};

export interface TextureAsset {
  id: string;
  file?: File;
  url: string;
  sourceUrl?: string;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  hue: number;
  brightness: number;
  contrast: number;
  scale: number;
  scaleX?: number;
  scaleY?: number;
  isCrop?: boolean;
  sourceX?: number;
  sourceY?: number;
  sourceW?: number;
  sourceH?: number;
  isKeyed?: boolean;
  originalId?: string;
  rotation?: number; // 0, 90, 180, 270
  paddingX?: number;
  paddingY?: number;
  offsetX?: number;
  offsetY?: number;
  backgroundColor?: string; // hex or 'transparent'
  backgroundMode?: 'contour' | 'all';
  inverted?: boolean;
  grayscale?: boolean;
  originalUrl?: string; // To keep track of the un-keyed version
}

export type AppMode = 'atlas' | 'adjust' | 'channel-pack' | 'layering';
export type GridMode = 'fixed' | 'packing';
export type ResizeMode = 'fill' | 'fit' | 'crop';
export type AddMode = 'as-is' | 'replace-bg';
export type DragMode = 'replace' | 'swap' | 'overlay';

export interface GridSettings {
  mode: GridMode;
  keepSquare: boolean;
  cellSize: number;
  cellY?: number;
  padding: number;
  backgroundColor: string; // was clearColor
  clearTolerance: number;
  packingAlgo?: 'potpack' | 'shelf';
  backgroundFillMode?: 'transparent' | 'solid';
}


export interface Layer {
  id: string;
  asset: TextureAsset;
  opacity: number;
  transparentColor: string | null; // hex color like #ff00ff
  tolerance: number; // 0-255
  visible: boolean;
}


export interface ChannelMapping {
  r: { asset: TextureAsset | null; sourceChannel: 'r' | 'g' | 'b' | 'a' };
  g: { asset: TextureAsset | null; sourceChannel: 'r' | 'g' | 'b' | 'a' };
  b: { asset: TextureAsset | null; sourceChannel: 'r' | 'g' | 'b' | 'a' };
  a: { asset: TextureAsset | null; sourceChannel: 'r' | 'g' | 'b' | 'a' };
}

export interface PBRSet {
  baseColor: { asset: TextureAsset | null; active: boolean };
  normal: { asset: TextureAsset | null; active: boolean };
  orm: { asset: TextureAsset | null; active: boolean };
}

export interface AdjustSettings {
  targetW: number | 'source';
  targetH: number | 'source';
}

export type AtlasStatus = 'parametric' | 'modified' | 'baked';

export interface AppState {
  atlasEntries: TextureAsset[];
  libraryAssets: TextureAsset[];
  modifiedAssets: TextureAsset[];
  gridSettings: GridSettings;
  sourceGridSettings: GridSettings;
  packerMapping: ChannelMapping;
  pbrSet: PBRSet;
  layeringLayers: Layer[];
  dragMode: DragMode;
  resizeMode: ResizeMode;
  addMode: AddMode;
  atlasStatus: AtlasStatus;
  canvasWidth: number;
  canvasHeight: number;
  adjustSettings: AdjustSettings;
  lastSourceAssetId: string | null;
  lastMainAssetId: string | null;
  currentSourceAsset: TextureAsset | null;
  clearedCells: string[];
  autoDetectEnabled: boolean;
  addTextEnabled: boolean;
  textColor: string;
  debugIslands: { x: number; y: number; w: number; h: number }[];
  debugIslandDetection: boolean;
  textureName: string;
}


