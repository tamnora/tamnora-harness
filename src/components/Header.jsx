import { useState } from 'react';
import { Sun, Moon, RotateCcw, Download, Settings, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';

// Tamnora logo SVG as a component
function TamnoraLogo({ className }) {
  return (
    <svg
      viewBox="0 0 512 512"
      preserveAspectRatio="xMidYMid meet"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
    >
      <g>
        <path d="m249.50146,42.36712a186.23739,195.02795 0 0 0 -95.82014,43.3547a223.0162,233.54273 0 0 0 -26.03808,28.15328c-1.75757,2.52218 -4.36139,6.27141 -5.79346,8.11194a13.66999,14.31523 0 0 0 4.62175,22.49536c8.39729,3.74923 13.01904,1.02252 23.69467,-14.24705a190.40349,199.39071 0 0 1 18.22665,-19.70052a160.58989,168.16985 0 0 1 71.60473,-37.28776a118.47326,124.06532 0 0 1 29.94378,-2.1132a123.02995,128.83706 0 0 1 48.10536,7.29394a169.7683,177.78152 0 0 1 51.42522,30.2665c10.74072,10.29332 13.01902,11.72486 18.03136,11.72486a13.01902,13.63356 0 0 0 13.7351,-14.3834c0,-4.90808 -1.88778,-7.97564 -9.11333,-14.5879a178.2307,186.64332 0 0 0 -41.07508,-29.65299a172.30701,180.44006 0 0 0 -61.51498,-19.15515a156.2285,163.60262 0 0 0 -40.03356,-0.27267z" fill="currentColor" stroke="currentColor" />
        <path d="m470.04404,148.50431c-4.62175,0.4772 -23.36916,1.9087 -41.59583,3.27207l-50.90444,3.95374c-9.76428,0.74987 -22.26256,1.77235 -27.66545,2.04503a60.53856,63.39601 0 0 0 -10.936,1.36336c-0.52076,0 -19.0729,38.65112 -41.33547,85.20969c-37.62503,78.80193 -40.35903,84.86886 -39.90337,88.61809a13.47471,14.11072 0 0 0 24.41071,6.81678c1.1717,-1.70419 18.22665,-36.94694 37.82031,-78.25658c32.54761,-69.25842 35.73727,-74.98451 38.1458,-75.52988c1.36699,-0.34082 12.04261,-1.15887 23.62956,-2.04503l38.34107,-2.93122c9.50391,-0.81801 27.01451,-2.18135 38.73165,-2.9994s23.69467,-1.9087 26.03808,-2.52222a13.01902,13.63356 0 0 0 10.08975,-20.04132c-2.99438,-6.95313 -8.59257,-8.38466 -24.86637,-6.95313z" fill="currentColor" stroke="currentColor" />
        <path d="m281.26793,164.72824c-3.84063,0.61352 -39.90337,4.29458 -56.04698,5.79426c-9.30859,0.74987 -20.24461,1.9087 -24.3456,2.45404l-23.82485,2.38588c-8.98313,0.81802 -19.52855,1.9087 -23.36917,2.38588s-15.42756,1.63603 -25.64752,2.52222s-23.95503,2.18135 -30.39945,2.93122s-16.92475,1.9087 -23.36917,2.45402c-21.41631,1.77238 -48.10535,4.97623 -50.70917,6.06693a14.12564,14.79239 0 0 0 -7.81143,15.95126c1.3887,2.27226 2.77739,4.54452 4.16608,6.81678l6.43511,4.61892s134.75642,-13.13986 138.46683,-13.61706s11.91242,-1.36336 17.9012,-1.9087c30.26925,-2.79488 43.87417,-4.02191 49.14689,-4.7036c6.50953,-0.88616 7.29067,0 4.62176,4.15823c-0.78114,1.09069 -4.94724,9.40713 -9.56899,18.60981s-8.46239,17.04192 -8.85294,17.65544s-4.75194,9.27082 -9.82941,19.56414s-10.61053,21.60917 -12.62847,25.42658l-9.76428,19.56415c-3.45004,6.81678 -7.09538,13.9744 -7.94162,15.67858s-5.98875,11.72486 -11.26148,22.49536s-10.28505,20.85934 -11.19638,22.49537s-4.36139,8.4528 -7.68122,15.20142s-8.2671,16.63292 -11.00109,22.01816l-10.54542,20.99566c-2.99436,6.20329 -7.61614,15.26959 -10.08975,20.45031c-6.50952,12.40655 -6.50952,19.29148 0,24.74492a15.23227,15.95126 0 0 0 14.58133,1.70419c3.51511,-1.97688 5.2076,-4.63541 13.93036,-22.15453c3.64531,-7.22577 8.46236,-16.90559 10.74072,-21.541c4.88214,-9.47533 13.01904,-25.8356 21.02575,-42.05951c5.14252,-10.29332 8.1369,-16.22392 21.93708,-43.55918c2.47363,-4.90808 5.14253,-10.36149 5.98874,-12.20203s4.94724,-10.29334 9.24352,-18.6098l14.32096,-28.35778c3.64532,-7.29394 7.74632,-15.67858 9.3086,-18.6098s6.18404,-12.40655 10.48033,-21.06383s8.91805,-17.85997 10.28504,-20.45034s5.79347,-11.58849 9.82941,-19.56414s9.69917,-19.70049 13.01902,-25.7674c5.85856,-12.06567 5.79346,-11.86118 0.45567,-10.97501z" fill="currentColor" stroke="currentColor" />
        <path d="m429.8152,266.57087a15.75305,16.4966 0 0 0 -8.2671,6.81678a108.12315,113.22664 0 0 0 -3.64532,11.5885a155.83792,163.19362 0 0 1 -137.22069,115.06717a163.71444,171.4419 0 0 1 -57.80455,-6.81678c-7.94161,-2.65855 -12.10771,-2.52222 -16.01344,0a13.01902,13.63356 0 0 0 -2.34343,21.541a26.42867,27.67611 0 0 0 11.39169,5.86242a181.74583,190.32438 0 0 0 148.28689,-19.08695a185.00058,193.73277 0 0 0 79.0256,-103.81951c5.92367,-18.67795 5.2727,-25.15391 -3.25477,-29.65297a11.78221,12.33837 0 0 0 -10.15486,-1.49968z" fill="currentColor" stroke="currentColor" />
      </g>
    </svg>
  );
}

const MODEL_FILTER_THRESHOLD = 8;

export function Header({ dark, onToggleTheme, modelId, onModelChange, onReset, onDownload, hasMessages, models = [], modelsLoading = false, modelsError = null, providers = [], providerId, onProviderChange, onOpenSettings, activeSkillName, fontSize = 16, onFontSizeChange }) {
  const [modelFilter, setModelFilter] = useState('');

  // Reset the model filter whenever the provider changes (adjust state on prop change)
  const [prevProviderId, setPrevProviderId] = useState(providerId);
  if (prevProviderId !== providerId) {
    setPrevProviderId(providerId);
    setModelFilter('');
  }

  const activeProvider = providers.find((p) => p.id === providerId);
  const filter = modelFilter.trim().toLowerCase();
  const filteredModels = filter
    ? models.filter(
        (m) =>
          m.label.toLowerCase().includes(filter) || m.id.toLowerCase().includes(filter)
      )
    : models;

  // Keep the selected model visible even if it doesn't match the filter
  const selected = models.find((m) => m.id === modelId);
  const visibleModels =
    selected && !filteredModels.some((m) => m.id === selected.id)
      ? [selected, ...filteredModels]
      : filteredModels;

  return (
    <header className="w-full bg-background/95 backdrop-blur border-b border-border py-3 px-3 shrink-0">
      <div className="flex items-center justify-between gap-2">
        {/* Brand */}
        <div className="flex items-center gap-2 text-primary">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-5 shrink-0">
            <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z" />
          </svg>
          <span className="font-semibold text-foreground text-base">Tamnora Chat</span>
          {activeSkillName && activeSkillName !== 'Asistente general' && (
            <span className="hidden sm:inline-flex text-[10px] px-1.5 py-0.5 rounded-full bg-primary/15 text-primary font-medium">
              {activeSkillName}
            </span>
          )}
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-1">
          <Button variant="icon" size="icon" onClick={onOpenSettings} title="Configuración">
            <Settings className="size-4" />
          </Button>
          <Button variant="icon" size="icon" onClick={onToggleTheme} title={dark ? 'Modo claro' : 'Modo oscuro'}>
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </Button>
        </div>
      </div>

      {/* Font size controls */}
      <div className="flex justify-end mt-2">
        <div className="flex items-center border border-border rounded-md overflow-hidden">
          <button
            onClick={() => onFontSizeChange(fontSize - 1)}
            disabled={fontSize <= 12}
            title="Reducir texto"
            className="px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-30 transition-colors"
          >
            A-
          </button>
          <span className="px-1 text-[10px] tabular-nums text-muted-foreground select-none border-x border-border">{fontSize}</span>
          <button
            onClick={() => onFontSizeChange(fontSize + 1)}
            disabled={fontSize >= 22}
            title="Ampliar texto"
            className="px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-30 transition-colors"
          >
            A+
          </button>
        </div>
      </div>

      {/* Provider selector */}
      {providers.length > 0 && (
        <div className="flex items-center gap-2 mt-2">
          <span className="text-xs text-muted-foreground shrink-0">Proveedor</span>
          <Select
            value={providerId ?? ''}
            onChange={(e) => onProviderChange?.(e.target.value)}
            className="flex-1 text-sm"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </div>
      )}

      {/* Model filter */}
      {!modelsLoading && models.length > MODEL_FILTER_THRESHOLD && (
        <div className="relative mt-2">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <input
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            placeholder={`Filtrar modelos${activeProvider ? ` de ${activeProvider.label}` : ''} (${models.length})…`}
            className="w-full h-8 rounded-md border border-input bg-background pl-8 pr-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      )}

      {/* Model selector row */}
      <div className="flex items-center gap-2 mt-2">
        <Select
          value={modelId}
          onChange={(e) => onModelChange(e.target.value)}
          className="flex-1 font-medium text-sm"
          disabled={modelsLoading}
          title={activeProvider ? `${activeProvider.label} — ${modelId}` : modelId}
        >
          {modelsLoading ? (
            <option value="">Cargando modelos...</option>
          ) : visibleModels.length === 0 ? (
            <option value="">{models.length === 0 ? 'Sin modelos disponibles' : 'Sin coincidencias'}</option>
          ) : (
            visibleModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.vision ? '👁 ' : ''}
                {m.toolSupport === true ? '🔧 ' : ''}
                {m.label}
              </option>
            ))
          )}
        </Select>

        <Button
          variant="icon"
          size="icon"
          onClick={onReset}
          disabled={!hasMessages}
          title="Nueva conversación"
        >
          <RotateCcw className="size-4" />
        </Button>

        <Button
          variant="icon"
          size="icon"
          onClick={onDownload}
          disabled={!hasMessages}
          title="Descargar conversación"
        >
          <Download className="size-4" />
        </Button>
      </div>

      {!modelsLoading && modelsError && (
        <p className="text-[11px] text-destructive mt-1 truncate" title={modelsError}>
          No se pudieron cargar los modelos: {modelsError}
        </p>
      )}
    </header>
  );
}
