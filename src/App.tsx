import React, { useState, useRef, useCallback, useEffect, useMemo, useLayoutEffect } from 'react';
import { TextureAsset, AppMode, GridSettings, ChannelMapping, PBRSet, Layer, AppState, VIRTUAL_MAIN_ATLAS_ID, ResizeMode, initialPackerMapping, initialPBRSet } from './types';
import { MainAtlas } from './components/MainAtlas';
import { SourceAtlas } from './components/SourceAtlas';
import { SecondaryAtlas } from './components/SecondaryAtlas';
import { Toolbox } from './components/Toolbox';
import { ChannelPackerMode } from './components/ChannelPackerMode';
import { LayeringMode } from './components/LayeringMode';
import { AdjustMode } from './components/AdjustMode';
import { FolderOpen, LayoutTemplate, Layers, Palette, SlidersHorizontal, Undo2, Redo2, Plus, Image as ImageIcon, ExternalLink, Type, MousePointer, Grid3X3, RotateCw, Trash2, Minus, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { cn, checkGridDensity, hexToRgb, detectContentBounds } from './lib/utils';
import { useHistory } from './hooks/useHistory';
import { useAtlas } from './hooks/useAtlas';
import { useGridSlice } from './hooks/useGridSlice';
import { useAutoDetect } from './hooks/useAutoDetect';
import { useAtlasOps } from './hooks/useAtlasOps';
import { useAssetLibrary } from './hooks/useAssetLibrary';
import { AddTilesCommand, PatchCommand, SetMainTilesCommand, RemoveTilesCommand, SetSourceAssetCommand } from './lib/Commands';
import potpack from 'potpack';
import { tileRegistry } from './lib/TileRegistry';
import { GridGeometry } from './lib/GridGeometry';
import { generateId, renderTilesToCanvas, applyAlphaKey, loadImage, canvasToBlobURL, processImageBackground } from './lib/canvas';
import { persistAppState, loadPersistedAppState, restoreAssetUrls, persistAppMode, loadAppMode, cleanupAssetBlobs } from './lib/Storage';

const FORGE_CONFIG_KEY = 'forge_config_v1';

const getInitialState = (): AppState => {
  const baseState: AppState = {
    atlasEntries: [],
    libraryAssets: [],
    modifiedAssets: [],
    gridSettings: {
      mode: 'fixed',
      keepSquare: true,
      cellSize: 128, cellY: 128,
      padding: 0,
      backgroundColor: '#000000',
      clearTolerance: 10,
      packingAlgo: 'potpack',
      backgroundFillMode: 'transparent',
    },
    sourceGridSettings: {
      mode: 'fixed',
      keepSquare: true,
      cellSize: 128, cellY: 128,
      padding: 0,
      backgroundColor: '#000000',
      clearTolerance: 10,
      backgroundFillMode: 'transparent',
    },
    packerMapping: initialPackerMapping,
    pbrSet: initialPBRSet,
    layeringLayers: [],
    dragMode: 'replace',
    resizeMode: 'fill',
    addMode: 'replace-bg',
    atlasStatus: 'parametric',
    canvasWidth: 0,
    canvasHeight: 0,
    adjustSettings: { targetW: 'source', targetH: 'source' },
    lastSourceAssetId: null,
    lastMainAssetId: null,
    currentSourceAsset: null,    clearedCells: [],    autoDetectEnabled: false,
    addTextEnabled: false,
    textColor: '#ffffff',
    debugIslands: [],
    debugIslandDetection: false,
    textureName: 'T_Texture_BC',
  };

  const persisted = loadPersistedAppState();
  if (persisted) {
    return {
      ...baseState,
      ...persisted,
      // atlasEntries and currentSourceAsset will have URLs restored via useEffect
    };
  }
  return baseState;
};

interface ContextMenuProps {
  x: number;
  y: number;
  selectedEntries: TextureAsset[];
  rightClickedEntry?: TextureAsset;
  hasSelection: boolean;
  onAction: (action: string, value?: any) => void;
  onClose: () => void;
}

function ContextMenu({ x, y, selectedEntries, rightClickedEntry, hasSelection, onAction, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: -1000, y: -1000 });

  useLayoutEffect(() => {
    if (menuRef.current) {
      const rect = menuRef.current.getBoundingClientRect();
      let nextX = x;
      let nextY = y;

      if (x + rect.width > window.innerWidth) {
        nextX = window.innerWidth - rect.width - 10;
      }
      if (y + rect.height > window.innerHeight) {
        nextY = window.innerHeight - rect.height - 10;
      }
      
      setPos({ x: nextX, y: nextY });
    }
  }, [x, y]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose]);

  const canCopy = hasSelection && !!rightClickedEntry;
  const hasEntries = selectedEntries.length > 0 || !!rightClickedEntry;

  if (!hasEntries && !hasSelection) return null;

  return (
    <div 
      ref={menuRef}
      className="fixed z-[1000] bg-zinc-900 border border-zinc-800 rounded-lg shadow-2xl py-1 min-w-[180px] animate-in fade-in zoom-in duration-100"
      style={{ left: pos.x, top: pos.y }}
    >
      <div className="px-3 py-1.5 text-[10px] font-bold text-zinc-500 uppercase tracking-wider border-b border-zinc-800 mb-1">
        {selectedEntries.length > 1 ? `${selectedEntries.length} items selected` : 'Cell Options'}
      </div>

      {selectedEntries.length > 0 && (
        <button
          onClick={() => onAction('rotate')}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors"
        >
          <RotateCw className="w-4 h-4 text-zinc-500" />
          <span>Rotate 90°</span>
        </button>
      )}

      {canCopy && (
        <button
          onClick={() => onAction('copy-to-selected', rightClickedEntry)}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-blue-400 hover:bg-blue-900/20 hover:text-blue-300 transition-colors border-t border-zinc-800/50"
        >
          <Copy className="w-4 h-4" />
          <span>Copy to Selected</span>
        </button>
      )}

      {selectedEntries.length > 0 && (
        <>
          <div className="flex items-center justify-between px-3 py-2 text-sm text-zinc-300">
            <div className="flex items-center gap-2">
              <LayoutTemplate className="w-4 h-4 text-zinc-500" />
              <span>Padding X</span>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => onAction('paddingX', -1)} className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"><Minus className="w-3.5 h-3.5" /></button>
              <span className="min-w-[1.5rem] text-center font-mono text-xs">{selectedEntries[0]?.paddingX || 0}</span>
              <button onClick={() => onAction('paddingX', 1)} className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"><Plus className="w-3.5 h-3.5" /></button>
            </div>
          </div>

          <div className="flex items-center justify-between px-3 py-2 text-sm text-zinc-300">
            <div className="flex items-center gap-2">
              <LayoutTemplate className="w-4 h-4 text-zinc-500" />
              <span>Padding Y</span>
            </div>
            <div className="flex items-center gap-1">
              <button onClick={() => onAction('paddingY', -1)} className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"><Minus className="w-3.5 h-3.5" /></button>
              <span className="min-w-[1.5rem] text-center font-mono text-xs">{selectedEntries[0]?.paddingY || 0}</span>
              <button onClick={() => onAction('paddingY', 1)} className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"><Plus className="w-3.5 h-3.5" /></button>
            </div>
          </div>

          <div className="px-3 py-2">
            <div className="flex items-center justify-between text-sm text-zinc-300 mb-2">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-zinc-500" />
                <span>Effects</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 mb-2">
              <label className="flex items-center gap-1.5 cursor-pointer group bg-zinc-800/50 px-2 py-1 rounded border border-zinc-700 hover:bg-zinc-800 transition-colors">
                <input 
                  type="checkbox" 
                  className="sr-only peer"
                  checked={selectedEntries[0]?.grayscale || false}
                  onChange={() => onAction('grayscale')}
                />
                <span className="text-[10px] text-zinc-400 peer-checked:text-white transition-colors uppercase font-bold">Grayscale</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer group bg-zinc-800/50 px-2 py-1 rounded border border-zinc-700 hover:bg-zinc-800 transition-colors">
                <input 
                  type="checkbox" 
                  className="sr-only peer"
                  checked={selectedEntries[0]?.inverted || false}
                  onChange={() => onAction('inverted')}
                />
                <span className="text-[10px] text-zinc-400 peer-checked:text-white transition-colors uppercase font-bold">Invert</span>
              </label>
            </div>

            <div className="space-y-3 mb-4 mt-2">
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-zinc-500 font-bold uppercase tracking-wider">
                  <span>Brightness</span>
                  <span className="font-mono text-zinc-400">{Math.round(selectedEntries[0]?.brightness ?? 100)}%</span>
                </div>
                <input 
                  type="range" min="0" max="300" 
                  value={selectedEntries[0]?.brightness ?? 100}
                  onChange={(e) => onAction('brightness', Number(e.target.value))}
                  className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  title="Adjust brightness (0-300%)"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] text-zinc-500 font-bold uppercase tracking-wider">
                  <span>Contrast</span>
                  <span className="font-mono text-zinc-400">{Math.round(selectedEntries[0]?.contrast ?? 100)}%</span>
                </div>
                <input 
                  type="range" min="0" max="300" 
                  value={selectedEntries[0]?.contrast ?? 100}
                  onChange={(e) => onAction('contrast', Number(e.target.value))}
                  className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-blue-500"
                  title="Adjust contrast (0-300%)"
                />
              </div>
            </div>

            <div className="flex items-center justify-between text-sm text-zinc-300 mb-2">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-zinc-500" />
                <span>Background</span>
              </div>
              <label className="flex items-center gap-1.5 cursor-pointer group">
                <input 
                  type="checkbox" 
                  className="sr-only peer"
                  checked={selectedEntries[0]?.backgroundMode === 'contour'}
                  onChange={() => onAction('background-mode')}
                />
                <div className="w-7 h-4 bg-zinc-800 rounded-full peer peer-checked:bg-blue-600 relative transition-colors border border-zinc-700">
                  <div className="absolute top-0.5 left-0.5 w-2.5 h-2.5 bg-zinc-400 rounded-full transition-transform peer-checked:translate-x-3 peer-checked:bg-white" />
                </div>
                <span className="text-[10px] text-zinc-500 group-hover:text-zinc-300 transition-colors uppercase font-bold">Contour</span>
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5 px-1">
              {['transparent', '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', 'detect'].map(color => (
                <button
                  key={color}
                  onClick={() => onAction(color === 'detect' ? 'background-detect' : 'background', color)}
                  className={cn(
                    "w-5 h-5 rounded-sm border transition-all",
                    color === 'transparent' ? "checkerboard" : (color === 'detect' ? "bg-gradient-to-br from-blue-500 via-purple-500 to-pink-500 flex items-center justify-center text-[6px] font-bold text-white" : ""),
                    (selectedEntries[0]?.backgroundColor === color || (color === 'detect' && selectedEntries[0]?.backgroundColor === null)) ? "border-white ring-1 ring-white/50" : "border-zinc-700 hover:border-zinc-500"
                  )}
                  style={color !== 'transparent' && color !== 'detect' ? { backgroundColor: color } : {}}
                  title={color === 'detect' ? 'Detect background from corners' : color}
                >
                  {color === 'detect' && "AUTO"}
                </button>
              ))}
              <input 
                type="color" 
                className="w-5 h-5 bg-transparent border-0 p-0 cursor-pointer"
                onChange={(e) => onAction('background', e.target.value)}
              />
            </div>
          </div>

          <div className="border-t border-zinc-800 mt-1 pt-2 px-3 pb-2">
            <div className="flex items-center gap-2 text-[10px] font-bold text-zinc-500 uppercase tracking-wider mb-2">
              <SlidersHorizontal className="w-3 h-3" />
              <span>Precise Offset</span>
            </div>
            <div className="flex items-center justify-center gap-1">
              <div className="grid grid-cols-3 gap-1">
                <div />
                <button 
                  onClick={() => onAction('offset-y', -1)}
                  className="p-1.5 bg-zinc-800 hover:bg-zinc-700 rounded border border-zinc-700 text-zinc-400 hover:text-white transition-colors"
                >
                  <ChevronUp className="w-4 h-4" />
                </button>
                <div />
                
                <button 
                  onClick={() => onAction('offset-x', -1)}
                  className="p-1.5 bg-zinc-800 hover:bg-zinc-700 rounded border border-zinc-700 text-zinc-400 hover:text-white transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button 
                  onClick={() => onAction('recenter')}
                  className="p-1.5 bg-zinc-800 hover:bg-zinc-700 rounded border border-zinc-700 text-zinc-400 hover:text-white transition-colors flex items-center justify-center"
                  title="Recenter content"
                >
                  <div className="w-1.5 h-1.5 bg-blue-500 rounded-full shadow-[0_0_5px_rgba(59,130,246,0.5)]" />
                </button>
                <button 
                  onClick={() => onAction('offset-x', 1)}
                  className="p-1.5 bg-zinc-800 hover:bg-zinc-700 rounded border border-zinc-700 text-zinc-400 hover:text-white transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <div />
                <button 
                  onClick={() => onAction('offset-y', 1)}
                  className="p-1.5 bg-zinc-800 hover:bg-zinc-700 rounded border border-zinc-700 text-zinc-400 hover:text-white transition-colors"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
                <div />
              </div>
              <div className="flex flex-col gap-1 ml-4 text-[10px] font-mono text-zinc-500">
                <div>X: {Math.round(selectedEntries[0]?.offsetX || 0)}</div>
                <div>Y: {Math.round(selectedEntries[0]?.offsetY || 0)}</div>
              </div>
            </div>
          </div>
        </>
      )}


      <div className="border-t border-zinc-800 mt-1 pt-1">
        <button
          onClick={() => onAction('remove')}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-400 hover:bg-red-950/30 hover:text-red-300 transition-colors"
        >
          <Trash2 className="w-4 h-4" />
          <span>Remove</span>
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [mode, setMode] = useState<AppMode>(() => loadAppMode() || 'atlas');
  const { state, set, executeCommand, undo, redo, canUndo, canRedo, past, future } = useHistory<AppState>(getInitialState());

  // Restore Blob URLs on boot
  useEffect(() => {
    const restore = async () => {
      const persisted = loadPersistedAppState();
      if (persisted) {
        const restored = await restoreAssetUrls(persisted);
        set(prev => ({
          ...prev,
          atlasEntries: restored.atlasEntries || prev.atlasEntries,
          currentSourceAsset: restored.currentSourceAsset || prev.currentSourceAsset,
        }));
        
        // Register restored assets in the tile registry
        if (restored.atlasEntries) tileRegistry.registerMany(restored.atlasEntries);
        if (restored.currentSourceAsset) tileRegistry.register(restored.currentSourceAsset);
      }
    };
    restore();
  }, []);

  // Periodically clean up orphaned blob URLs and IndexedDB assets
  useEffect(() => {
    const activeAssets = [
      ...state.libraryAssets,
      ...state.atlasEntries,
      ...state.modifiedAssets,
    ];
    if (state.currentSourceAsset) activeAssets.push(state.currentSourceAsset);
    
    // Channel Packer assets
    Object.values(state.packerMapping).forEach(m => { if (m.asset) activeAssets.push(m.asset); });
    // PBR assets
    Object.values(state.pbrSet).forEach(p => { if (p.asset) activeAssets.push(p.asset); });
    // Layering assets
    state.layeringLayers.forEach(l => { if (l.asset) activeAssets.push(l.asset); });

    // CRITICAL: Include assets from history so they don't disappear on undo/redo
    past.forEach(batch => batch.forEach(cmd => activeAssets.push(...cmd.getAssets())));
    future.forEach(batch => batch.forEach(cmd => activeAssets.push(...cmd.getAssets())));

    tileRegistry.garbageCollect(activeAssets);
    
    // Cleanup IndexedDB
    const activeIds = new Set(activeAssets.map(a => a.id));
    cleanupAssetBlobs(activeIds);

  }, [state, past, future]);

  const [splitRatio, setSplitRatio] = useState(0.5);
  const [isResizing, setIsResizing] = useState(false);
  const splitPaneRef = useRef<HTMLDivElement>(null);

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [selectedCells, setSelectedCells] = useState<string[]>([]);
  const [hoverInfo, setHoverInfo] = useState<{ pos: { x: number, y: number } | null, cell: { cx: number, cy: number } | null, source: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number,
    y: number,
    cx: number,
    cy: number,
    entry?: TextureAsset,
    selectedEntries: TextureAsset[]
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const prevGridModeRef = useRef(state.gridSettings.mode);

  const handleMainCellRightClick = useCallback((x: number, y: number, w: number, h: number, cx: number, cy: number, entry?: TextureAsset, screenX?: number, screenY?: number) => {
    if (screenX !== undefined && screenY !== undefined) {
      // Find selected entries if the clicked cell is part of selection
      let selectedEntries: TextureAsset[] = [];
      if (selectedCells.includes(`${cx},${cy}`)) {
        const geo = new GridGeometry(state.gridSettings, state.canvasWidth, state.canvasHeight);
        selectedEntries = state.atlasEntries.filter(e => {
          // Check if this entry's center is in any of the selected cells
          return selectedCells.some(cellKey => {
            const [scx, scy] = cellKey.split(',').map(Number);
            return geo.isTileInCell(e.x, e.y, e.width, e.height, e.scale, scx, scy);
          });
        });
      }

      setContextMenu({
        x: screenX,
        y: screenY,
        cx,
        cy,
        entry,
        selectedEntries: selectedEntries.length > 0 ? selectedEntries : (entry ? [entry] : [])
      });
    }
  }, [state.atlasEntries, selectedCells, state.gridSettings, state.canvasWidth, state.canvasHeight]);

  const handleHoverChange = useCallback((source: string, pos: { x: number, y: number } | null, cell: { cx: number, cy: number } | null) => {
    if (pos) {
      setHoverInfo({ pos, cell, source });
    } else {
      setHoverInfo(prev => prev?.source === source ? null : prev);
    }
  }, []);

  const handleContextMenuAction = useCallback(async (action: string, value?: any) => {
    if (!contextMenu) return;

    if (action === 'remove') {
      executeCommand(new RemoveTilesCommand(contextMenu.selectedEntries));
      setContextMenu(null);
      return;
    }

    if (action === 'copy-to-selected') {
      const source = value || contextMenu.selectedEntries[0];
      const geo = new GridGeometry(state.gridSettings, state.canvasWidth, state.canvasHeight);
      
      const newEntries: TextureAsset[] = selectedCells.map(cellKey => {
        const [cx, cy] = cellKey.split(',').map(Number);
        const pos = geo.getPosFromCell(cx, cy);
        return {
          ...source,
          id: generateId(),
          x: pos.x,
          y: pos.y,
        };
      });

      const idsToReplace = new Set<string>();
      if (state.dragMode !== 'overlay') {
        state.atlasEntries.forEach(e => {
          if (selectedCells.some(cellKey => {
            const [cx, cy] = cellKey.split(',').map(Number);
            return geo.isTileInCell(e.x, e.y, e.width, e.height, e.scale, cx, cy);
          })) {
            idsToReplace.add(e.id);
          }
        });
      }

      const nextEntries = [...state.atlasEntries.filter(e => !idsToReplace.has(e.id)), ...newEntries];
      executeCommand(new SetMainTilesCommand(state.atlasEntries, nextEntries, state.atlasStatus, state.atlasStatus, state.lastMainAssetId, state.lastMainAssetId));
      setContextMenu(null);
      return;
    }

    const ids = contextMenu.selectedEntries.map(e => e.id);
    let updatedEntries = [...state.atlasEntries];
    let changed = false;

    if (action === 'rotate' || action === 'padding' || action === 'paddingX' || action === 'paddingY' || action === 'grayscale' || action === 'inverted' || action === 'recenter' || action === 'offset-x' || action === 'offset-y' || action === 'brightness' || action === 'contrast') {
      const geo = new GridGeometry(state.gridSettings, state.canvasWidth, state.canvasHeight);
      
      const updatedPromises = state.atlasEntries.map(async (e): Promise<TextureAsset> => {
        if (ids.includes(e.id)) {
          changed = true;
          if (action === 'rotate') return { ...e, rotation: ((e.rotation || 0) + 90) % 360 };
          if (action === 'padding') return { ...e, paddingX: (e.paddingX || 0) + value, paddingY: (e.paddingY || 0) + value };
          if (action === 'paddingX') return { ...e, paddingX: (e.paddingX || 0) + value };
          if (action === 'paddingY') return { ...e, paddingY: (e.paddingY || 0) + value };
          if (action === 'offset-x') return { ...e, offsetX: (e.offsetX || 0) + value };
          if (action === 'offset-y') return { ...e, offsetY: (e.offsetY || 0) + value };
          if (action === 'grayscale') return { ...e, grayscale: !e.grayscale };
          if (action === 'inverted') return { ...e, inverted: !e.inverted };
          if (action === 'brightness') return { ...e, brightness: value };
          if (action === 'contrast') return { ...e, contrast: value };
          if (action === 'recenter') {
             const img = await loadImage(e.url);
             const canvas = document.createElement('canvas');
             canvas.width = img.naturalWidth;
             canvas.height = img.naturalHeight;
             const ctx = canvas.getContext('2d');
             if (ctx) {
               ctx.drawImage(img, 0, 0);
               const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
               const bounds = detectContentBounds(imageData, e.backgroundColor || null, state.gridSettings.clearTolerance);
               
               if (bounds) {
                 const sX = e.scaleX ?? e.scale;
                 const sY = e.scaleY ?? e.scale;
                 const dw = e.width * sX;
                 const dh = e.height * sY;
                 
                 // bounds is in pixel space of the image.
                 // We want (bounds.x + bounds.w/2) to be at the center of the cell (dw/2).
                 // However, the image itself is drawn at (-dw/2, -dh/2) relative to (dw/2, dh/2).
                 // Wait, the DRAW logic in canvas.ts is:
                 // ctx.translate(dw/2 + ox, dh/2 + oy)
                 // ctx.drawImage(..., -dw/2 + px, -dh/2 + py, dw - 2*px, dh - 2*py)
                 
                 // If px=0, the image center (img.w/2) maps to the cell center (dw/2).
                 // We want the content center (bounds.x + bounds.w/2) to map to the cell center.
                 // Content center relative to image center:
                 const contentCenterX = bounds.x + bounds.w / 2;
                 const imageCenterX = img.naturalWidth / 2;
                 const contentCenterY = bounds.y + bounds.h / 2;
                 const imageCenterY = img.naturalHeight / 2;
                 
                 const diffX = (imageCenterX - contentCenterX) * sX;
                 const diffY = (imageCenterY - contentCenterY) * sY;
                 
                 // Snap tile to its current grid cell
                 const tileCenterX = e.x + dw / 2;
                 const tileCenterY = e.y + dh / 2;
                 const { cx, cy } = geo.getCellAtPos(tileCenterX, tileCenterY);
                 const cellPos = geo.getPosFromCell(cx, cy);

                 return { 
                   ...e, 
                   x: cellPos.x,
                   y: cellPos.y,
                   offsetX: diffX,
                   offsetY: diffY
                 };
               }
             }
             // Fallback to simple snap if island detection fails
             const { cx, cy } = geo.getCellAtPos(e.x + (e.width * (e.scaleX ?? e.scale)) / 2, e.y + (e.height * (e.scaleY ?? e.scale)) / 2);
             const cellPos = geo.getPosFromCell(cx, cy);
             return { ...e, x: cellPos.x, y: cellPos.y, offsetX: 0, offsetY: 0 };
          }
        }
        return e;
      });
      updatedEntries = await Promise.all(updatedPromises);
    }

    if (action === 'background-mode') {
      const updatedPromises = state.atlasEntries.map(async (e): Promise<TextureAsset> => {
        if (ids.includes(e.id)) {
          changed = true;
          const nextMode: 'all' | 'contour' = e.backgroundMode === 'contour' ? 'all' : 'contour';
          const nextEntry = { ...e, backgroundMode: nextMode };

          if (e.isKeyed) {
            const sourceUrl = e.originalUrl || e.url;
            const img = await loadImage(sourceUrl);
            const keyColor = e.backgroundColor || state.gridSettings.backgroundColor;
            const tolerance = state.gridSettings.clearTolerance;
            const processedUrl = await processImageBackground(img, nextMode, keyColor, tolerance);
            return { ...nextEntry, url: processedUrl, originalUrl: sourceUrl };
          }
          return nextEntry;
        }
        return e;
      });
      updatedEntries = await Promise.all(updatedPromises);
    }

    if (action === 'background' || action === 'background-detect') {
      const targetColor = action === 'background-detect' ? null : value; 

      const results = await Promise.all(contextMenu.selectedEntries.map(async (e) => {
        // To avoid cumulative degradation, always process from the original if available
        const sourceUrl = e.originalUrl || e.url;
        const img = await loadImage(sourceUrl);
        
        // Use the entry's individual background mode if set, or fallback to 'all'
        const mode = e.backgroundMode || 'all';
        
        // Use the grid background color as the key to remove, or null for auto
        const keyColor = action === 'background-detect' ? null : (state.gridSettings.backgroundColor);
        const tolerance = state.gridSettings.clearTolerance;

        const processedUrl = await processImageBackground(img, mode, keyColor, tolerance);
        return { 
          id: e.id, 
          url: processedUrl, 
          originalUrl: e.originalUrl || e.url,
          backgroundColor: targetColor,
          isKeyed: true 
        };
      }));

      updatedEntries = state.atlasEntries.map(e => {
        const res = results.find(r => r.id === e.id);
        if (res) {
          changed = true;
          return { ...e, ...res };
        }
        return e;
      });
    }

    if (changed) {
      executeCommand(new SetMainTilesCommand(state.atlasEntries, updatedEntries, state.atlasStatus, state.atlasStatus, state.lastMainAssetId, state.lastMainAssetId));
      
      setContextMenu(prev => prev ? {
          ...prev,
          selectedEntries: updatedEntries.filter(e => ids.includes(e.id))
      } : null);
    }
  }, [contextMenu, state.atlasEntries, state.atlasStatus, state.lastMainAssetId, state.gridSettings, executeCommand]);

  const { canvasWidth, canvasHeight } = state;

  const mainAtlas = useAtlas(state.gridSettings, canvasWidth, canvasHeight, {
    entries: state.atlasEntries,
    setEntries: (newEntries) => {
      const next = typeof newEntries === 'function' ? newEntries(state.atlasEntries) : newEntries;
      executeCommand(new SetMainTilesCommand(state.atlasEntries, next, state.atlasStatus, state.atlasStatus, state.lastMainAssetId, state.lastMainAssetId));
    },
  });
  const { performGridSlice, handleMaterialize, handleSourceCellClick, handleSourceCellRightClick } =
    useGridSlice(state, canvasWidth, canvasHeight, mainAtlas.geo, selectedCells, set, executeCommand);

  // After auto-detect updates gridSettings, re-slice the current source image so
  // the entries immediately reflect the newly detected cell size and padding.
  const onAutoDetectSettingsApplied = useCallback((gs: GridSettings) => {
    const sourceAsset = [...state.libraryAssets, ...state.modifiedAssets]
      .find(t => t.id === state.lastSourceAssetId);
    if (sourceAsset && gs.mode === 'fixed') {
      const validated = checkGridDensity(sourceAsset.width, sourceAsset.height, gs.cellSize, gs.cellY || gs.cellSize);
      if (!validated) return;
      
      const finalGs = { ...gs, cellSize: validated.cellSize, cellY: validated.cellY };
      set(prev => ({ ...prev, gridSettings: finalGs, atlasEntries: [], clearedCells: [], lastMainAssetId: null, atlasStatus: 'parametric' }));
      performGridSlice(sourceAsset, state.canvasWidth, state.canvasHeight, true, finalGs);
    }
  }, [state.libraryAssets, state.modifiedAssets, state.lastSourceAssetId,
      state.canvasWidth, state.canvasHeight, set, performGridSlice]);

  const handleResultExport = useCallback((url: string, name: string) => {
    let finalName = name;
    if (state.textureName) {
      const ext = name.split('.').pop() || 'png';
      if (name.startsWith('adjusted_')) {
        finalName = `${state.textureName}_adjusted.${ext}`;
      } else if (name === 'packed_texture.png') {
        finalName = `${state.textureName}_packed.${ext}`;
      } else if (name === 'layered_texture.png') {
        finalName = `${state.textureName}_layered.${ext}`;
      } else {
        // Fallback or other cases
        finalName = `${state.textureName}.${ext}`;
      }
    }

    const link = document.createElement('a');
    link.download = finalName;
    link.href = url;
    link.click();

    // Add to library
    const img = new Image();
    img.onload = () => {
      const id = generateId();
      const newAsset: TextureAsset = {
        id,
        url: url,
        name: finalName,
        width: img.naturalWidth,
        height: img.naturalHeight,
        x: 0,
        y: 0,
        hue: 0,
        brightness: 100,
        contrast: 100,
        scale: 1,
      };
      set(prev => {
        const existingIdx = prev.libraryAssets.findIndex(a => a.name === finalName);
        let libraryAssets = [...prev.libraryAssets];
        let finalId = id;
        let isReplacement = false;
        if (existingIdx !== -1) {
          finalId = libraryAssets[existingIdx].id;
          isReplacement = true;
          if (libraryAssets[existingIdx].url.startsWith('blob:')) {
            URL.revokeObjectURL(libraryAssets[existingIdx].url);
          }
          libraryAssets[existingIdx] = { ...newAsset, id: finalId };
        } else {
          libraryAssets = [newAsset, ...libraryAssets];
        }

        if (!isReplacement) {
          return { ...prev, libraryAssets };
        }

        const updateRef = (a: TextureAsset) => {
          if (a.id === finalId) {
            return {
              ...a,
              url: newAsset.url,
              file: newAsset.file,
              sourceUrl: newAsset.sourceUrl,
              width: newAsset.width,
              height: newAsset.height,
            };
          }
          return a;
        };

        return {
          ...prev,
          libraryAssets,
          atlasEntries: prev.atlasEntries.map(updateRef),
          layeringLayers: prev.layeringLayers.map(l => ({ ...l, asset: updateRef(l.asset) })),
          packerMapping: {
            r: { ...prev.packerMapping.r, asset: prev.packerMapping.r.asset ? updateRef(prev.packerMapping.r.asset) : null },
            g: { ...prev.packerMapping.g, asset: prev.packerMapping.g.asset ? updateRef(prev.packerMapping.g.asset) : null },
            b: { ...prev.packerMapping.b, asset: prev.packerMapping.b.asset ? updateRef(prev.packerMapping.b.asset) : null },
            a: { ...prev.packerMapping.a, asset: prev.packerMapping.a.asset ? updateRef(prev.packerMapping.a.asset) : null },
          },
          pbrSet: {
            baseColor: { ...prev.pbrSet.baseColor, asset: prev.pbrSet.baseColor.asset ? updateRef(prev.pbrSet.baseColor.asset) : null },
            normal: { ...prev.pbrSet.normal, asset: prev.pbrSet.normal.asset ? updateRef(prev.pbrSet.normal.asset) : null },
            orm: { ...prev.pbrSet.orm, asset: prev.pbrSet.orm.asset ? updateRef(prev.pbrSet.orm.asset) : null },
          },
          currentSourceAsset: prev.currentSourceAsset ? updateRef(prev.currentSourceAsset) : null
        };
      });
    };
    img.src = url;
  }, [set, state.textureName]);

  const { handleAutoDetectMainGrid, handleAutoDetectSourceGrid } =
    useAutoDetect(state, canvasWidth, canvasHeight, set, onAutoDetectSettingsApplied);

  const { packAtlas, fixGrid, packElements, exportAtlas, exportGridZip, createNewAtlas, addToLibrary } =
    useAtlasOps(state, canvasWidth, canvasHeight, mainAtlas.geo, set, executeCommand, () => {
      setSelectedAssetId(null);
      setSelectedCells([]);
    });

  const { addFilesToLibrary, handleOpenDirectory, handleLoadFiles, handleClearLibrary } =
    useAssetLibrary(state, set, fileInputRef);

  // ── Derived state ──────────────────────────────────────────────────────────

  const virtualMainAtlasPreview = useMemo(() => {
    // Generate a lightweight SVG preview of the current main atlas
    const w = state.canvasWidth;
    const h = state.canvasHeight;
    const bgColor = state.gridSettings.backgroundColor;
    const sourceAsset = state.lastSourceAssetId ? state.libraryAssets.find(t => t.id === state.lastSourceAssetId) : null;
    
    // We'll use a data URL for the SVG
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <rect width="${w}" height="${h}" fill="${bgColor}" />
        ${sourceAsset && state.atlasStatus !== 'baked' ? `
          <image href="${sourceAsset.sourceUrl || sourceAsset.url}" width="${w}" height="${h}" preserveAspectRatio="none" />
          ${state.clearedCells.map(key => {
            const [cx, cy] = key.split(',').map(Number);
            const sw = state.gridSettings.cellSize;
            const sh = state.gridSettings.cellY || sw;
            return `<rect x="${cx * sw}" y="${cy * sh}" width="${sw}" height="${sh}" fill="${bgColor}" />`;
          }).join('')}
        ` : ''}
        ${state.atlasEntries.map(t => {
          const sX = t.scaleX ?? t.scale;
          const sY = t.scaleY ?? t.scale;
          return `
            <g filter="hue-rotate(${t.hue}deg) brightness(${t.brightness}%) contrast(${t.contrast || 100}%)">
              <image href="${t.url}" x="${t.x}" y="${t.y}" width="${t.width * sX}" height="${t.height * sY}" preserveAspectRatio="none" />
            </g>
          `;
        }).join('')}
      </svg>
    `.replace(/\n/g, '').replace(/>\s+</g, '><');
    
    return `data:image/svg+xml;base64,${btoa(svg)}`;
  }, [state.atlasEntries, state.canvasWidth, state.canvasHeight, state.gridSettings, state.lastSourceAssetId, state.libraryAssets, state.clearedCells, state.atlasStatus]);

  const handleGetMainAtlasSnapshot = useCallback(async () => {
    const sourceAsset = state.lastSourceAssetId ? state.libraryAssets.find(t => t.id === state.lastSourceAssetId) : null;
    const sw = state.gridSettings.cellSize;
    const sh = state.gridSettings.cellY || sw;
    
    const canvas = await renderTilesToCanvas(
      state.atlasEntries,
      state.canvasWidth,
      state.canvasHeight,
      state.gridSettings,
      {
        sourceAsset,
        clearedCells: state.clearedCells,
        cellW: sw,
        cellH: sh,
        stepX: sw,
        stepY: sh
      }
    );
    return await canvasToBlobURL(canvas);
  }, [state.atlasEntries, state.canvasWidth, state.canvasHeight, state.gridSettings, state.lastSourceAssetId, state.libraryAssets, state.clearedCells]);

  const activeAssets = useMemo(() => {
    // Show the source atlas texture as one item rather than individual slices
    const sourceAsset = state.lastSourceAssetId
      ? state.libraryAssets.find(t => t.id === state.lastSourceAssetId)
      : null;

    const candidates: TextureAsset[] = [
      {
        id: VIRTUAL_MAIN_ATLAS_ID,
        name: 'Main Atlas (Canvas)',
        url: '', // Will be handled specifically
        width: state.canvasWidth,
        height: state.canvasHeight,
        x: 0, y: 0, hue: 0, brightness: 100, contrast: 100, scale: 1
      },
      ...(sourceAsset ? [sourceAsset] : []),
      ...state.modifiedAssets,
      ...state.layeringLayers.map(l => l.asset),
      ...[state.packerMapping.r.asset, state.packerMapping.g.asset,
          state.packerMapping.b.asset, state.packerMapping.a.asset].filter((t): t is TextureAsset => t !== null),
      ...[state.pbrSet.baseColor.asset, state.pbrSet.normal.asset,
          state.pbrSet.orm.asset].filter((t): t is TextureAsset => t !== null),
    ];
    return candidates.filter((v, i, a) => a.findIndex(t => t.id === v.id) === i);
  }, [state.lastSourceAssetId, state.libraryAssets, state.modifiedAssets,
      state.layeringLayers, state.packerMapping, state.pbrSet]);

  const selectedAsset = useMemo(() => {
    if (mode === 'atlas' && selectedCells.length > 0) {
      const [cx, cy] = selectedCells[0].split(',').map(Number);
      return state.atlasEntries.find(t => mainAtlas.geo.isTileInCell(t.x, t.y, t.width, t.height, t.scale, cx, cy)) ?? null;
    }
    if (selectedAssetId) {
      return state.modifiedAssets.find(t => t.id === selectedAssetId)
          ?? state.libraryAssets.find(t => t.id === selectedAssetId)
          ?? state.atlasEntries.find(t => t.id === selectedAssetId)
          ?? null;
    }
    return null;
  }, [mode, selectedCells, selectedAssetId, state.atlasEntries, state.modifiedAssets, state.libraryAssets, mainAtlas.geo]);

  // ── Handlers ───────────────────────────────────────────────────────────────

  const updateAsset = useCallback((id: string, updates: Partial<TextureAsset>) => {
    set(prev => {
      if (prev.atlasEntries.some(t => t.id === id))
        return { ...prev, atlasEntries: prev.atlasEntries.map(t => t.id === id ? { ...t, ...updates } : t) };
      if (prev.modifiedAssets.some(t => t.id === id))
        return { ...prev, modifiedAssets: prev.modifiedAssets.map(t => t.id === id ? { ...t, ...updates } : t) };
      if (prev.libraryAssets.some(t => t.id === id)) {
        const asset = prev.libraryAssets.find(t => t.id === id)!;
        const modified = { ...asset, ...updates, id: generateId() };
        setSelectedAssetId(modified.id);
        return { ...prev, modifiedAssets: [...prev.modifiedAssets, modified] };
      }
      return prev;
    });
  }, [set]);

  const handleAssetClick = useCallback(async (asset: TextureAsset, isDrag: boolean = false) => {
    let effectiveAsset = asset;
    if (asset.id === VIRTUAL_MAIN_ATLAS_ID) {
      const url = await handleGetMainAtlasSnapshot();
      effectiveAsset = { ...asset, url, id: generateId(), name: `Snapshot ${new Date().toLocaleTimeString()}` };
      set(prev => ({ ...prev, modifiedAssets: [...prev.modifiedAssets, effectiveAsset] }));
    }

    if (mode === 'atlas') {
      // Only allow replacing via click if it's completely empty (Initial State)
      if (state.canvasWidth > 0 && !isDrag) return;

      const shouldSlice = state.gridSettings.mode === 'fixed';
      
      // If auto-detect is enabled, we detect settings first then slice
      if (state.autoDetectEnabled && shouldSlice) {
        // Set basic state first so UI updates canvas size
        set(prev => ({
          ...prev,
          canvasWidth: effectiveAsset.width, canvasHeight: effectiveAsset.height,
          lastSourceAssetId: effectiveAsset.id,
          lastMainAssetId: prev.lastMainAssetId,
          clearedCells: [],
          atlasEntries: [],
          atlasStatus: 'parametric'
        }));
        setSelectedAssetId(null);
        setSelectedCells([]);

        // Trigger auto-detect for main grid using this asset
        // This will call onAutoDetectSettingsApplied, but we'll also slice here to be sure
        const newMainSettings = await handleAutoDetectMainGrid(effectiveAsset);
        await handleAutoDetectSourceGrid(effectiveAsset);
        
        if (newMainSettings) {
           const validated = checkGridDensity(effectiveAsset.width, effectiveAsset.height, newMainSettings.cellSize, newMainSettings.cellY || newMainSettings.cellSize);
           if (!validated) return;
           const finalSettings = { ...newMainSettings, cellSize: validated.cellSize, cellY: validated.cellY };
           
           // Ensure state is updated if guard changed the settings
           if (finalSettings.cellSize !== newMainSettings.cellSize || finalSettings.cellY !== newMainSettings.cellY) {
             set(prev => ({ ...prev, gridSettings: finalSettings }));
           }
           
           performGridSlice(effectiveAsset, effectiveAsset.width, effectiveAsset.height, false, finalSettings);
        }
        return;
      }

      set(prev => {
        const newMainAssetId = shouldSlice ? prev.lastMainAssetId : generateId();
        return {
          ...prev,
          canvasWidth: effectiveAsset.width, canvasHeight: effectiveAsset.height,
          atlasEntries: shouldSlice ? [] : [{ ...effectiveAsset, id: newMainAssetId, x: 0, y: 0 }], 
          lastSourceAssetId: effectiveAsset.id,
          lastMainAssetId: newMainAssetId,
          clearedCells: [],
        };
      });
      setSelectedAssetId(null);
      setSelectedCells([]);
      
      if (shouldSlice) {
        performGridSlice(effectiveAsset, effectiveAsset.width, effectiveAsset.height, false);
      }
    } else if (mode === 'adjust') {
      if (state.libraryAssets.some(a => a.id === effectiveAsset.id) || effectiveAsset.id === VIRTUAL_MAIN_ATLAS_ID) {
        const existing = state.modifiedAssets.find(a => a.name === effectiveAsset.name && (effectiveAsset.file ? a.file === effectiveAsset.file : a.url === effectiveAsset.url));
        if (existing) {
          setSelectedAssetId(existing.id);
        } else {
          const modified = { ...effectiveAsset, id: generateId() };
          set(prev => ({ ...prev, modifiedAssets: [...prev.modifiedAssets, modified] }));
          setSelectedAssetId(modified.id);
        }
      } else {
        setSelectedAssetId(effectiveAsset.id);
      }
    } else if (mode === 'layering') {
      const newLayer: Layer = {
        id: generateId(), asset: { ...effectiveAsset },
        opacity: 1, transparentColor: null, tolerance: 10, visible: true,
      };
      set(prev => ({ ...prev, layeringLayers: [newLayer, ...prev.layeringLayers] }));
    }
  }, [mode, state.libraryAssets, state.modifiedAssets, state.autoDetectEnabled, state.gridSettings, state.canvasWidth, handleGetMainAtlasSnapshot, handleAutoDetectMainGrid, handleAutoDetectSourceGrid, performGridSlice, set]);

  const handleMainAtlasDrop = useCallback(async (assetOrId: string | TextureAsset, x: number, y: number) => {
    console.log(`[Forge] handleMainAtlasDrop: assetOrId=${typeof assetOrId === 'string' ? assetOrId : assetOrId.id}, x=${x}, y=${y}`);
    let asset: TextureAsset | undefined;
    
    if (typeof assetOrId === 'string') {
      asset = [...state.libraryAssets, ...state.modifiedAssets, ...state.atlasEntries, ...activeAssets].find(t => t.id === assetOrId);
    } else {
      asset = assetOrId;
    }
    
    if (!asset) {
      console.warn(`[Forge] Drop failed: Asset not found.`);
      return;
    }

    if (state.libraryAssets.some(t => t.id === asset!.id) || 
        state.modifiedAssets.some(t => t.id === asset!.id) || 
        asset.id === VIRTUAL_MAIN_ATLAS_ID) {
      console.log(`[Forge] Browser/Virtual asset dropped. Triggering handleAssetClick (Replace Source mode).`);
      handleAssetClick(asset, true);
      return;
    }

    let finalX = x, finalY = y;
    if (state.gridSettings.mode !== 'packing') {
      const snapped = mainAtlas.geo.snap(x, y);
      finalX = snapped.x; finalY = snapped.y;
      console.log(`[Forge] Grid Snap: Original(${x},${y}) -> Snapped(${finalX},${finalY})`);

      if (x === 0 && y === 0) {
        if (selectedCells.length > 0) {
          const [scx, scy] = selectedCells[0].split(',').map(Number);
          ({ x: finalX, y: finalY } = mainAtlas.geo.getPosFromCell(scx, scy));
          console.log(`[Forge] Priority to selected cell at (${scx},${scy}) -> pos(${finalX},${finalY})`);
        } else {
          console.log(`[Forge] Detected drop at (0,0). Searching for first empty cell...`);
          outer: for (let r = 0; r < mainAtlas.geo.rows; r++) {
            for (let c = 0; c < mainAtlas.geo.cols; c++) {
              if (!state.atlasEntries.some(t => mainAtlas.geo.isTileInCell(t.x, t.y, t.width, t.height, t.scale, c, r))) {
                ({ x: finalX, y: finalY } = mainAtlas.geo.getPosFromCell(c, r));
                console.log(`[Forge] Teleporting to first empty cell at (${c},${r}) -> pos(${finalX},${finalY})`);
                break outer;
              }
            }
          }
        }
      }
    } else if (x === 0 && y === 0) {
      // Packing mode: find an empty spot by scanning the canvas
      console.log(`[Forge] Packing mode auto-placement for drop at (0,0).`);
      const padding = state.gridSettings.padding || 2;
      const aw = asset.width * (asset.scaleX ?? asset.scale ?? 1);
      const ah = asset.height * (asset.scaleY ?? asset.scale ?? 1);
      
      let found = false;
      const step = 8;
      // Search for the first spot that doesn't collide with existing entries
      outer: for (let py = padding; py <= state.canvasHeight - ah - padding; py += step) {
        for (let px = padding; px <= state.canvasWidth - aw - padding; px += step) {
          const collision = state.atlasEntries.some(e => {
            const ew = e.width * (e.scaleX ?? e.scale);
            const eh = e.height * (e.scaleY ?? e.scale);
            return px < e.x + ew + padding && px + aw + padding > e.x &&
                   py < e.y + eh + padding && py + ah + padding > e.y;
          });
          if (!collision) {
            finalX = px; finalY = py;
            found = true;
            break outer;
          }
        }
      }
      if (!found) {
        console.warn("[Forge] No empty space found in canvas for new element.");
        finalX = padding; finalY = padding;
      }
      console.log(`[Forge] Auto-placed new entry at (${finalX}, ${finalY})`);
    }

    const isPacking = state.gridSettings.mode === 'packing';
    let entryW = asset.width;
    let entryH = asset.height;
    let entryX = finalX;
    let entryY = finalY;
    let entryScale = asset.scale || 1;
    let sourceX: number | undefined;
    let sourceY: number | undefined;
    let sourceW: number | undefined;
    let sourceH: number | undefined;

    if (!isPacking) {
      const cellW = mainAtlas.geo.cellW;
      const cellH = mainAtlas.geo.cellH;
      
      if (state.resizeMode === 'fill') {
        entryW = cellW;
        entryH = cellH;
        entryScale = 1;
      } else if (state.resizeMode === 'fit') {
        // Scale to fit while maintaining aspect ratio (allows upscaling)
        entryScale = Math.min(cellW / asset.width, cellH / asset.height);
        entryW = asset.width;
        entryH = asset.height;
        entryX = finalX + (cellW - asset.width * entryScale) / 2;
        entryY = finalY + (cellH - asset.height * entryScale) / 2;
      } else if (state.resizeMode === 'crop') {
        entryW = Math.min(asset.width, cellW);
        entryH = Math.min(asset.height, cellH);
        entryScale = 1;
        entryX = finalX + Math.max(0, (cellW - asset.width) / 2);
        entryY = finalY + Math.max(0, (cellH - asset.height) / 2);
        
        sourceX = Math.max(0, (asset.width - cellW) / 2);
        sourceY = Math.max(0, (asset.height - cellH) / 2);
        sourceW = entryW;
        sourceH = entryH;
      }
    }

    let finalUrl = asset.url;
    let isKeyed = asset.isKeyed || false;
    if (state.dragMode === 'overlay') {
      console.log(`[Forge] Overlay mode drop: applying alpha key to ${asset.name}`);
      const img = await loadImage(asset.url);
      const tolerance = state.gridSettings.clearTolerance;
      const keyColor = hexToRgb(state.gridSettings.backgroundColor);
      finalUrl = await applyAlphaKey(img, keyColor, tolerance);
      isKeyed = true;
    }

    const newEntry: TextureAsset = {
      ...asset,
      id: generateId(),
      url: finalUrl,
      x: entryX, 
      y: entryY,
      width: entryW,
      height: entryH,
      scale: entryScale,
      brightness: (asset as any).brightness ?? 100,
      contrast: (asset as any).contrast ?? 100,
      sourceX,
      sourceY,
      sourceW,
      sourceH,
      isCrop: state.resizeMode === 'crop',
      isKeyed
    };
    tileRegistry.register(newEntry);
    
    let replacedEntries: TextureAsset[] = [];
    let cellKey: string | null = null;

    if (state.gridSettings.mode !== 'packing') {
      const { cx, cy } = mainAtlas.geo.getCellAtPos(finalX, finalY);
      console.log(`[Forge] Placing Entry: id=${newEntry.id}, cell=(${cx},${cy}), pos=(${finalX},${finalY})`);

      replacedEntries = state.dragMode === 'overlay' ? [] : state.atlasEntries.filter(t =>
        mainAtlas.geo.isTileInCell(t.x, t.y, t.width, t.height, t.scale, cx, cy)
      );
      cellKey = `${cx},${cy}`;
    }

    const nextClearedCells = (cellKey && !state.clearedCells.includes(cellKey))
      ? [...state.clearedCells, cellKey]
      : state.clearedCells;

    executeCommand([
      new AddTilesCommand([newEntry], replacedEntries, state.lastMainAssetId, asset.id),
      new PatchCommand(
        { lastSourceAssetId: state.lastSourceAssetId, lastMainAssetId: asset.id, clearedCells: nextClearedCells }, 
        { lastSourceAssetId: state.lastSourceAssetId, lastMainAssetId: state.lastMainAssetId, clearedCells: state.clearedCells }
      ),
      ]);
      }, [state.libraryAssets, state.modifiedAssets, state.atlasEntries, state.gridSettings, state.dragMode, state.lastMainAssetId, state.resizeMode, state.clearedCells, state.lastSourceAssetId, state.canvasHeight, state.canvasWidth, mainAtlas.geo, executeCommand, handleAssetClick, selectedCells]);

  // ── Effects ────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (state.dragMode !== 'overlay') return;
    
    const unkeyed = state.atlasEntries.filter(t => !t.isKeyed);
    if (unkeyed.length === 0) return;

    const process = async () => {
      console.log(`[Forge] Auto-keying ${unkeyed.length} unkeyed entries for Overlay mode`);
      const keyColor = hexToRgb(state.gridSettings.backgroundColor);
      const tolerance = state.gridSettings.clearTolerance;
      
      const updates: Record<string, string> = {};
      for (const t of unkeyed) {
        try {
          const img = await loadImage(t.url);
          updates[t.id] = await applyAlphaKey(img, keyColor, tolerance);
        } catch (e) {
          console.error(`[Forge] Auto-key failed for ${t.id}`, e);
        }
      }

      if (Object.keys(updates).length > 0) {
        set(prev => ({
          ...prev,
          atlasEntries: prev.atlasEntries.map(t => updates[t.id] 
            ? { ...t, url: updates[t.id], isKeyed: true } 
            : t
          )
        }));
      }
    };

    process();
  }, [state.dragMode, state.atlasEntries, state.gridSettings.backgroundColor, state.gridSettings.clearTolerance, set]);

  useEffect(() => {
    persistAppState(state);
  }, [state.gridSettings, state.sourceGridSettings, state.adjustSettings, state.autoDetectEnabled, state.textureName, state.atlasEntries, state.clearedCells, state.canvasWidth, state.canvasHeight, state.atlasStatus, state.currentSourceAsset]);

  useEffect(() => {
    persistAppMode(mode);
  }, [mode]);

  // Handle auto-slicing ONLY when switching grid modes
  useEffect(() => {
    const currentGridMode = state.gridSettings.mode;
    const prevGridMode = prevGridModeRef.current;
    prevGridModeRef.current = currentGridMode;

    if (mode !== 'atlas' || !state.lastSourceAssetId || currentGridMode === prevGridMode) return;
    
    const sourceAsset = [...state.libraryAssets, ...state.modifiedAssets].find(t => t.id === state.lastSourceAssetId);
    if (!sourceAsset) return;

    const isGridMode = currentGridMode === 'fixed';
    const wasGridMode = prevGridMode === 'fixed';
    
    // Guard: entering packing mode while dirty
    if (currentGridMode === 'packing' && wasGridMode && state.atlasStatus === 'modified') {
      if (!confirm('Switching to packing mode will "freeze" your manual moves. Continue?')) {
         // Revert the setting change - this is slightly messy without a controlled component but works for this architecture
         set(prev => ({ ...prev, gridSettings: { ...prev.gridSettings, mode: prevGridMode } }));
         prevGridModeRef.current = prevGridMode;
         return;
      }
    }

    // Only trigger if we are moving between "Slicing" and "Non-Slicing" states
    if (isGridMode && !wasGridMode) {
      set(prev => ({ ...prev, atlasStatus: 'parametric' }));
      performGridSlice(sourceAsset, state.canvasWidth, state.canvasHeight, true);
    } else if (currentGridMode === 'packing' && wasGridMode) {
      // Revert to full image THEN trigger pack to turn it into islands immediately
      set(prev => ({
        ...prev,
        atlasEntries: [{ ...sourceAsset, id: generateId(), x: 0, y: 0, isCrop: false }],
        clearedCells: [],
        atlasStatus: 'baked' // Set to baked immediately to hide background
      }));
      // Wait for state to settle then turn into islands
      setTimeout(() => packElements(), 50);
    }
  }, [state.gridSettings.mode, mode, state.lastSourceAssetId, state.libraryAssets, state.modifiedAssets, state.canvasWidth, state.canvasHeight, state.atlasStatus, performGridSlice, packElements, set]);

  useEffect(() => {
    if (!isResizing) return;
    const handleMove = (e: PointerEvent) => {
      if (!splitPaneRef.current) return;
      const rect = splitPaneRef.current.getBoundingClientRect();
      setSplitRatio(Math.min(Math.max(0.1, (e.clientX - rect.left) / rect.width), 0.9));
    };
    const handleUp = () => setIsResizing(false);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [isResizing]);

  useEffect(() => {
   const handleKeyDown = (e: KeyboardEvent) => {
     if (e.altKey && e.key.toLowerCase() === 'd') {
       e.preventDefault();
       set(prev => ({
         ...prev,
         debugIslandDetection: !prev.debugIslandDetection,
         debugIslands: !prev.debugIslandDetection ? prev.debugIslands : []
       }));
       return;
     }
     if (e.ctrlKey && e.key === 'z') { e.preventDefault(); undo(); }

      else if (e.ctrlKey && e.key === 'y') { e.preventDefault(); redo(); }
      else if (e.key === 'Escape') {
        setSelectedCells([]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undo, redo]);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col h-screen bg-zinc-950 text-zinc-200 overflow-hidden">
      <header className="h-14 border-b border-zinc-800 bg-zinc-900 flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2" title="Rancorous Texture Forge - Professional Texture Management">
            <div className="w-8 h-8 bg-blue-600 rounded flex items-center justify-center">
              <LayoutTemplate className="w-5 h-5 text-white" />
            </div>
            <h1 className="font-semibold text-lg tracking-tight">TextureForge</h1>
          </div>
          <div className="flex items-center bg-zinc-950 rounded-lg p-1 border border-zinc-800" title="Select application mode">
            {([
              { id: 'atlas', icon: LayoutTemplate, label: 'Atlas', tooltip: 'Atlas Layout Mode: Slice, pack, and arrange textures' },
              { id: 'adjust', icon: SlidersHorizontal, label: 'Adjust', tooltip: 'Adjust Mode: Resample, hue-shift, and brightness correction' },
              { id: 'channel-pack', icon: Palette, label: 'Channel Pack', tooltip: 'Channel Packer: Composite individual RGBA channels' },
              { id: 'layering', icon: Layers, label: 'Layering', tooltip: 'Layering Mode: Composite multiple textures with transparency' },
            ] as const).map((m) => (
              <button
                key={m.id}
                onClick={() => setMode(m.id as AppMode)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-sm font-medium flex items-center gap-2 transition-colors',
                  mode === m.id ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
                )}
                title={m.tooltip}
              >
                <m.icon className="w-4 h-4" />
                {m.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 border-l border-zinc-800 pl-4">
            <Type className="w-4 h-4 text-zinc-500" />
            <input
              type="text"
              value={state.textureName}
              onChange={(e) => set(prev => ({ ...prev, textureName: e.target.value }))}
              placeholder="T_Texture_BC"
              className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200 w-32 focus:outline-none focus:border-blue-500 transition-colors"
              title="Set the name used when exporting the texture"
            />
          </div>
          <div className="flex items-center gap-1 border-l border-zinc-800 pl-4">
            <button onClick={undo} disabled={!canUndo} className="p-1.5 rounded hover:bg-zinc-800 disabled:opacity-30 text-zinc-400" title="Undo (Ctrl+Z)">
              <Undo2 className="w-4 h-4" />
            </button>
            <button onClick={redo} disabled={!canRedo} className="p-1.5 rounded hover:bg-zinc-800 disabled:opacity-30 text-zinc-400" title="Redo (Ctrl+Y)">
              <Redo2 className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <input type="file" multiple accept="image/*" className="hidden" ref={fileInputRef} onChange={handleLoadFiles} />
          <a
            href="https://www.fab.com/listings/9b4a13ba-d6d9-4811-b993-4d628edf9d0c"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 bg-zinc-800 hover:bg-zinc-700 text-sm font-medium px-3 py-1.5 rounded transition-colors border border-zinc-700"
            title="Unreal Plugin"
          >
            <ExternalLink className="w-4 h-4" />
            Unreal Plugin
          </a>
          <button onClick={handleOpenDirectory} className="flex items-center gap-2 bg-zinc-800 hover:bg-zinc-700 text-sm font-medium px-3 py-1.5 rounded transition-colors border border-zinc-700" title="Load images or directories into the asset library">
            <FolderOpen className="w-4 h-4" />
            Load Assets
          </button>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {mode === 'atlas' && (
          <>
            <Toolbox
              selectedAsset={selectedAsset}
              updateAsset={(u) => { if (selectedAsset) updateAsset(selectedAsset.id, u); }}
              onPack={packAtlas}
              onPackElements={packElements}
              onNewAtlas={createNewAtlas}
              onFixGrid={fixGrid}
              onAutoDetect={handleAutoDetectMainGrid}
              onExport={exportAtlas}
              onAddToLibrary={addToLibrary}
              onExportZip={exportGridZip}
              gridSettings={state.gridSettings}

              onGridSettingsChange={(gs) => {
                const prev = state.gridSettings;
                const isModeSwitch = gs.mode !== prev.mode;
                const isStructuralChange = 
                  gs.cellSize !== prev.cellSize ||
                  gs.cellY !== prev.cellY ||
                  gs.padding !== prev.padding ||
                  gs.keepSquare !== prev.keepSquare ||
                  gs.packingAlgo !== prev.packingAlgo;

                const hasContent = state.atlasEntries.length > 0 || state.clearedCells.length > 0;
                const needsPrompt = (state.atlasStatus === 'modified' || state.atlasStatus === 'baked' || hasContent) && isStructuralChange;

                if (isModeSwitch || needsPrompt) {
                  const message = isModeSwitch 
                    ? `Switching to ${gs.mode === 'packing' ? 'Packing' : 'Grid'} mode will reset the canvas. Continue?`
                    : 'Changing grid settings will revert the atlas to the source image. Manual changes will be lost. Continue?';
                  
                  if (!confirm(message)) return;
                }
                
                // If we have a source asset and are in a grid mode, re-slice if structural or mode switch.
                const sourceAsset = [...state.libraryAssets, ...state.modifiedAssets].find(t => t.id === state.lastSourceAssetId);
                
                if (sourceAsset && gs.mode === 'fixed' && (isModeSwitch || isStructuralChange)) {
                   const validated = checkGridDensity(sourceAsset.width, sourceAsset.height, gs.cellSize, gs.cellY || gs.cellSize);
                   if (!validated) return;
                   
                   const finalGs = { ...gs, cellSize: validated.cellSize, cellY: validated.cellY };
                   set(prev => ({ ...prev, gridSettings: finalGs, atlasEntries: [], clearedCells: [], lastMainAssetId: null, atlasStatus: 'parametric' }));
                   performGridSlice(sourceAsset, state.canvasWidth, state.canvasHeight, true, finalGs);
                } else {
                   // If switching TO packing mode, or no source asset, just reset entries
                   if (isModeSwitch) {
                     set(prev => ({ ...prev, gridSettings: gs, atlasEntries: [], clearedCells: [], lastMainAssetId: null, atlasStatus: 'parametric' }));
                   } else {
                     set(prev => ({ ...prev, gridSettings: gs }));
                   }
                }
              }}
              dragMode={state.dragMode}
              setDragMode={(val) => set(prev => ({ ...prev, dragMode: val }))}
              resizeMode={state.resizeMode}
              onResizeModeChange={(rm) => set(prev => ({ ...prev, resizeMode: rm }))}
              addMode={state.addMode}
              onAddModeChange={(am) => set(prev => ({ ...prev, addMode: am }))}
              autoDetectEnabled={state.autoDetectEnabled}
              onAutoDetectEnabledChange={(val) => set(prev => ({ ...prev, autoDetectEnabled: val }))}
              debugIslandDetection={state.debugIslandDetection}
              onDebugIslandDetectionChange={(val) => set(prev => ({ ...prev, debugIslandDetection: val, debugIslands: val ? prev.debugIslands : [] }))}
              addTextEnabled={state.addTextEnabled}
              onAddTextEnabledChange={(val) => set(prev => ({ ...prev, addTextEnabled: val }))}
              textColor={state.textColor}
              onTextColorChange={(val) => set(prev => ({ ...prev, textColor: val }))}
              />
            <div className="flex-1 flex overflow-hidden" ref={splitPaneRef}>
              <div style={{ flex: canvasWidth > 0 ? splitRatio : 1 }} className="flex overflow-hidden">
                {canvasWidth > 0 ? (
                  <MainAtlas
                    entries={state.atlasEntries}
                    setEntries={(entries) => {
                      const next = typeof entries === 'function' ? (entries as any)(state.atlasEntries) : entries;
                      const newId = next.length > state.atlasEntries.length ? next[next.length - 1].id : state.lastMainAssetId;
                      executeCommand(new SetMainTilesCommand(state.atlasEntries, next, state.atlasStatus, state.atlasStatus, state.lastMainAssetId, newId));
                    }}
                    onRemoveEntry={(entry) => executeCommand(new RemoveTilesCommand([entry]))}
                    onDrop={handleMainAtlasDrop}
                    gridSettings={state.gridSettings}
                    selectedCells={selectedCells}
                    onSelectedCellsChange={setSelectedCells}
                    dragMode={state.dragMode}
                    canvasWidth={canvasWidth}
                    canvasHeight={canvasHeight}
                    tooltip="MMB: Pan | L-Click: Select | R-Drag: Move | R-Click: Options | Double R-Click: Clear | Ctrl+Z/Y: Undo/Redo"

                    sourceAsset={state.currentSourceAsset}
                    clearedCells={state.clearedCells}                    atlasStatus={state.atlasStatus}
                    onMaterialize={handleMaterialize}
                    onHoverChange={(pos, cell) => handleHoverChange('main', pos, cell)}
                    onCellRightClick={handleMainCellRightClick}
                    debugIslands={state.debugIslands}
                    addTextEnabled={state.addTextEnabled}
                    textColor={state.textColor}
                    lastMainAssetId={state.lastMainAssetId}
                  />
                ) : (
                  <div
                    className="flex-1 flex flex-col items-center justify-center bg-zinc-950 border-r border-zinc-800"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const asset = state.libraryAssets.find(t => t.id === e.dataTransfer.getData('text/plain'));
                      if (asset) handleAssetClick(asset, true);
                    }}
                  >
                    <div className="p-12 border-2 border-dashed border-zinc-800 rounded-3xl flex flex-col items-center gap-6 max-w-lg text-center">
                      <div className="w-20 h-20 bg-zinc-900 rounded-2xl flex items-center justify-center border border-zinc-800 shadow-inner">
                        <ImageIcon className="w-10 h-10 text-zinc-600" />
                      </div>
                      <div>
                        <h3 className="text-2xl font-bold text-zinc-200 tracking-tight">Create atlas or drag in existing one</h3>
                        <p className="text-sm text-zinc-500 mt-2 max-w-sm mx-auto leading-relaxed">
                          Start fresh with a specific resolution or drag a texture from the Asset Browser to automatically slice it into tiles.
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-3 w-full max-w-sm">
                        {[1024, 2048, 4096, 0].map(size => (
                          <button
                            key={size}
                            onClick={() => createNewAtlas(size)}
                            className={cn(
                              'flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-medium transition-all border',
                              size === 0
                                ? 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                                : 'bg-blue-600 border-blue-500 text-white hover:bg-blue-500 shadow-lg shadow-blue-900/20'
                            )}
                          >
                            {size === 0 ? <Plus className="w-4 h-4" /> : null}
                            {size === 0 ? 'Custom Size...' : `${size}x${size}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {canvasWidth > 0 && (
                <>
                  <div
                    className={cn('w-1 bg-zinc-800 hover:bg-blue-500 cursor-col-resize transition-colors z-50', isResizing && 'bg-blue-600 w-1.5')}
                    onPointerDown={(e) => { setIsResizing(true); e.preventDefault(); }}
                  />
                  <div style={{ flex: 1 - splitRatio }} className="flex overflow-hidden">
                    <SourceAtlas
                      onAddAsset={(asset) => handleMainAtlasDrop(asset, 0, 0)}
                      sourceAsset={state.currentSourceAsset}
                      onSourceAssetChange={(asset) => {
                        const sid = asset ? (asset.originalId || asset.id) : null;
                        executeCommand([
                          new SetSourceAssetCommand(state.currentSourceAsset, asset),
                          new PatchCommand(
                            { lastSourceAssetId: sid },
                            { lastSourceAssetId: state.lastSourceAssetId }
                          )
                        ]);
                      }}
                      gridSettings={state.sourceGridSettings}
                      onGridSettingsChange={(gs) => {
                        const sourceAsset = [...state.libraryAssets, ...state.modifiedAssets].find(t => t.id === state.lastSourceAssetId);
                        if (sourceAsset) {
                          const validated = checkGridDensity(sourceAsset.width, sourceAsset.height, gs.cellSize, gs.cellY || gs.cellSize);
                          if (!validated) return;
                          set(prev => ({ ...prev, sourceGridSettings: { ...gs, cellSize: validated.cellSize, cellY: validated.cellY } }));
                        } else {
                          set(prev => ({ ...prev, sourceGridSettings: gs }));
                        }
                      }}
                      onAutoDetectGrid={handleAutoDetectSourceGrid}
                      availableAssets={[...state.libraryAssets, ...state.modifiedAssets, ...state.atlasEntries]}
                      onSourceCellClick={handleSourceCellClick}
                      onSourceCellRightClick={handleSourceCellRightClick}
                      mainGridSettings={state.gridSettings}
                      canvasWidth={canvasWidth}
                      canvasHeight={canvasHeight}
                      autoDetectEnabled={state.autoDetectEnabled}
                      onAutoDetectEnabledChange={(enabled) => set(prev => ({ ...prev, autoDetectEnabled: enabled }))}
                      onHoverChange={(pos, cell) => handleHoverChange('source', pos, cell)}
                      resizeMode={state.resizeMode}
                      addMode={state.addMode}
                      dragMode={state.dragMode}
                    />
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {mode === 'adjust' && (
          <div
            className="flex-1 flex overflow-hidden"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData('text/plain');
              const asset = [...state.libraryAssets, ...state.modifiedAssets, ...state.atlasEntries, ...activeAssets].find(t => t.id === id);
              if (asset) handleAssetClick(asset, true);
            }}
          >
            <AdjustMode
              selectedAsset={selectedAsset}
              updateAsset={updateAsset}
              onExport={handleResultExport}
              adjustSettings={state.adjustSettings}
              onAdjustSettingsChange={(as) => set(prev => ({ ...prev, adjustSettings: as }))}
            />
          </div>
        )}

        {mode === 'channel-pack' && (
          <ChannelPackerMode
            availableAssets={[...state.libraryAssets, ...state.modifiedAssets, ...state.atlasEntries, ...activeAssets]}
            mapping={state.packerMapping}
            setMapping={(m) => set(prev => ({ ...prev, packerMapping: m }))}
            pbrSet={state.pbrSet}
            setPbrSet={(p) => set(prev => ({ ...prev, pbrSet: p }))}
            onExport={handleResultExport}
            onGetSnapshot={handleGetMainAtlasSnapshot}
          />
        )}

        {mode === 'layering' && (
          <LayeringMode
            availableAssets={[...state.libraryAssets, ...state.modifiedAssets, ...state.atlasEntries, ...activeAssets]}
            layers={state.layeringLayers}
            setLayers={(l) => set(prev => ({ ...prev, layeringLayers: l }))}
            onExport={handleResultExport}
            canvasWidth={canvasWidth}
            canvasHeight={canvasHeight}
            onGetSnapshot={handleGetMainAtlasSnapshot}
          />
        )}

        <SecondaryAtlas
           assets={state.libraryAssets}
           activeAssets={activeAssets}
           onAssetClick={handleAssetClick}
           onFilesDrop={addFilesToLibrary}
           onClear={handleClearLibrary}
           onGetSnapshot={handleGetMainAtlasSnapshot}
           virtualMainAtlasPreview={virtualMainAtlasPreview}
           lastMainAssetId={state.lastMainAssetId}
           lastSourceAssetId={state.lastSourceAssetId}
         />      </div>
      
      {/* Status Bar */}
      <footer className="h-8 border-t border-zinc-800 bg-zinc-900 flex items-center justify-between px-4 shrink-0 text-[11px] text-zinc-400 font-medium">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5">
            <MousePointer className="w-3.5 h-3.5 text-zinc-500" />
            <span className="text-zinc-500">Pixel:</span>
            <span className="font-mono text-zinc-200 min-w-[80px]">
              {hoverInfo?.pos ? `${Math.round(hoverInfo.pos.x)}, ${Math.round(hoverInfo.pos.y)}` : '---, ---'}
            </span>
          </div>
          
          {state.gridSettings.mode === 'fixed' && (
            <div className="flex items-center gap-1.5 border-l border-zinc-800 pl-4">
              <Grid3X3 className="w-3.5 h-3.5 text-zinc-500" />
              <span className="text-zinc-500">Grid Cell:</span>
              <span className="font-mono text-zinc-200 min-w-[60px]">
                {hoverInfo?.cell ? `${hoverInfo.cell.cx}, ${hoverInfo.cell.cy}` : '--, --'}
              </span>
            </div>
          )}
        </div>
        
        <div className="flex items-center gap-4">
          <div className="text-zinc-500 uppercase tracking-wider text-[9px] font-bold">
            {mode} mode
          </div>
        </div>
      </footer>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          selectedEntries={contextMenu.selectedEntries}
          rightClickedEntry={contextMenu.entry}
          hasSelection={selectedCells.length > 0}
          onAction={handleContextMenuAction}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
