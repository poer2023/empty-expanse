"use client";

import { useState, useCallback } from "react";
import { Map, MapMarker, MarkerContent, MapControls, MapColorThemeToggle, MapCustomColorEditor, DEFAULT_CUSTOM_PALETTE, useMap, type ColorPalette } from "@/components/ui/map";
import { Search, MapPin, Loader2, Palette, Sliders } from "lucide-react";

// 搜索框组件
function SearchBox({ onLocationFound }: { onLocationFound: (lng: number, lat: number, name: string) => void }) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSearch = async () => {
    if (!query.trim()) return;

    setLoading(true);
    setError("");

    try {
      // 使用 OpenStreetMap Nominatim 免费地理编码 API
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`,
        {
          headers: {
            "Accept-Language": "zh-CN,zh;q=0.9",
          },
        }
      );

      const data = await response.json();

      if (data && data.length > 0) {
        const { lon, lat, display_name } = data[0];
        onLocationFound(parseFloat(lon), parseFloat(lat), display_name);
      } else {
        setError("未找到该地点");
      }
    } catch {
      setError("搜索失败，请重试");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="absolute top-4 left-4 z-10 w-80">
      <div className="bg-background/95 backdrop-blur-sm rounded-lg shadow-lg border p-3">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              placeholder="搜索地点，如：深圳南山区"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <button
            onClick={handleSearch}
            disabled={loading}
            className="px-3 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {loading ? <Loader2 className="size-4 animate-spin" /> : "搜索"}
          </button>
        </div>
        {error && <p className="text-destructive text-xs mt-2">{error}</p>}
      </div>
    </div>
  );
}

// 飞行到目标位置的组件
function FlyToLocation({ longitude, latitude }: { longitude: number; latitude: number }) {
  const { map, isLoaded } = useMap();

  if (isLoaded && map) {
    map.flyTo({
      center: [longitude, latitude],
      zoom: 15,
      duration: 2000,
    });
  }

  return null;
}

type ColorMode = "preset" | "custom";

export default function Home() {
  const [marker, setMarker] = useState<{ lng: number; lat: number; name: string } | null>({
    lng: 116.4074,
    lat: 39.9042,
    name: "北京",
  });
  const [flyTarget, setFlyTarget] = useState<{ lng: number; lat: number } | null>(null);
  const [colorTheme, setColorTheme] = useState<"original" | "warm" | "sunset" | "terracotta">("original");
  const [colorMode, setColorMode] = useState<ColorMode>("preset");
  const [customPalette, setCustomPalette] = useState<ColorPalette>(DEFAULT_CUSTOM_PALETTE);

  const handleLocationFound = useCallback((lng: number, lat: number, name: string) => {
    // 简化显示名称
    const shortName = name.split(",")[0];
    setMarker({ lng, lat, name: shortName });
    setFlyTarget({ lng, lat });
  }, []);

  return (
    <div className="h-screen w-screen relative">
      <Map
        initialViewState={{
          longitude: 116.4074,
          latitude: 39.9042,
          zoom: 10,
        }}
      >
        <SearchBox onLocationFound={handleLocationFound} />

        {flyTarget && <FlyToLocation longitude={flyTarget.lng} latitude={flyTarget.lat} />}

        {marker && (
          <MapMarker longitude={marker.lng} latitude={marker.lat}>
            <MarkerContent>
              <div className="flex items-center gap-1.5 bg-primary text-primary-foreground px-3 py-1.5 rounded-full text-sm font-medium shadow-lg">
                <MapPin className="size-4" />
                {marker.name}
              </div>
            </MarkerContent>
          </MapMarker>
        )}

        <MapControls position="top-right" showZoom showCompass />

        {/* 模式切换按钮 */}
        <div className="absolute bottom-4 right-4 z-10">
          <div className="flex rounded-full border border-border bg-background/95 backdrop-blur-sm shadow-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setColorMode("preset")}
              className={`px-3 py-1.5 text-xs font-medium transition-all duration-200 flex items-center gap-1.5 ${colorMode === "preset"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
                }`}
            >
              <Palette className="size-3.5" />
              预设主题
            </button>
            <button
              type="button"
              onClick={() => setColorMode("custom")}
              className={`px-3 py-1.5 text-xs font-medium transition-all duration-200 flex items-center gap-1.5 ${colorMode === "custom"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
                }`}
            >
              <Sliders className="size-3.5" />
              自定义
            </button>
          </div>
        </div>

        {/* 根据模式显示不同的颜色控制器 */}
        {colorMode === "preset" ? (
          <MapColorThemeToggle
            value={colorTheme}
            onChange={setColorTheme}
            position="bottom-left"
          />
        ) : (
          <MapCustomColorEditor
            value={customPalette}
            onChange={setCustomPalette}
            position="bottom-left"
          />
        )}
      </Map>
    </div>
  );
}
