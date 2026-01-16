"use client";

import MapLibreGL, { type PopupOptions, type MarkerOptions } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X, Minus, Plus, Locate, Maximize, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

// Check document class for theme (works with next-themes, etc.)
function getDocumentTheme(): Theme | null {
  if (typeof document === "undefined") return null;
  if (document.documentElement.classList.contains("dark")) return "dark";
  if (document.documentElement.classList.contains("light")) return "light";
  return null;
}

// Get system preference
function getSystemTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function useResolvedTheme(themeProp?: "light" | "dark"): "light" | "dark" {
  const [detectedTheme, setDetectedTheme] = useState<"light" | "dark">(
    () => getDocumentTheme() ?? getSystemTheme()
  );

  useEffect(() => {
    if (themeProp) return; // Skip detection if theme is provided via prop

    // Watch for document class changes (e.g., next-themes toggling dark class)
    const observer = new MutationObserver(() => {
      const docTheme = getDocumentTheme();
      if (docTheme) {
        setDetectedTheme(docTheme);
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    // Also watch for system preference changes
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleSystemChange = (e: MediaQueryListEvent) => {
      // Only use system preference if no document class is set
      if (!getDocumentTheme()) {
        setDetectedTheme(e.matches ? "dark" : "light");
      }
    };
    mediaQuery.addEventListener("change", handleSystemChange);

    return () => {
      observer.disconnect();
      mediaQuery.removeEventListener("change", handleSystemChange);
    };
  }, [themeProp]);

  return themeProp ?? detectedTheme;
}

type MapContextValue = {
  map: MapLibreGL.Map | null;
  isLoaded: boolean;
};

const MapContext = createContext<MapContextValue | null>(null);

function useMap() {
  const context = useContext(MapContext);
  if (!context) {
    throw new Error("useMap must be used within a Map component");
  }
  return context;
}

const defaultStyles = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
};

type MapStyleOption = string | MapLibreGL.StyleSpecification;

type Theme = "light" | "dark";

type MapProps = {
  children?: ReactNode;
  /**
   * Theme for the map. If not provided, automatically detects system preference.
   * Pass your theme value here.
   */
  theme?: Theme;
  /** Custom map styles for light and dark themes. Overrides the default Carto styles. */
  styles?: {
    light?: MapStyleOption;
    dark?: MapStyleOption;
  };
  /** Map projection type. Use `{ type: "globe" }` for 3D globe view. */
  projection?: MapLibreGL.ProjectionSpecification;
  /** Show map labels in Simplified Chinese. Defaults to false. */
  showChineseLabels?: boolean;
} & Omit<MapLibreGL.MapOptions, "container" | "style">;

type MapRef = MapLibreGL.Map;

const DefaultLoader = () => (
  <div className="absolute inset-0 flex items-center justify-center">
    <div className="flex gap-1">
      <span className="size-1.5 rounded-full bg-muted-foreground/60 animate-pulse" />
      <span className="size-1.5 rounded-full bg-muted-foreground/60 animate-pulse [animation-delay:150ms]" />
      <span className="size-1.5 rounded-full bg-muted-foreground/60 animate-pulse [animation-delay:300ms]" />
    </div>
  </div>
);

/** Apply Chinese labels to all symbol layers */
function applyChineseLabels(mapInstance: MapLibreGL.Map) {
  const style = mapInstance.getStyle();
  if (!style?.layers) return;

  style.layers.forEach((layer) => {
    if (layer.type === "symbol") {
      try {
        // Use coalesce to fallback: zh-Hans -> zh -> default name
        mapInstance.setLayoutProperty(layer.id, "text-field", [
          "coalesce",
          ["get", "name:zh-Hans"],
          ["get", "name:zh"],
          ["get", "name"],
        ]);
      } catch {
        // Ignore layers that don't support text-field
      }
    }
  });
}

const Map = forwardRef<MapRef, MapProps>(function Map(
  { children, theme: themeProp, styles, projection, showChineseLabels = false, ...props },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [mapInstance, setMapInstance] = useState<MapLibreGL.Map | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isStyleLoaded, setIsStyleLoaded] = useState(false);
  const currentStyleRef = useRef<MapStyleOption | null>(null);
  const styleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resolvedTheme = useResolvedTheme(themeProp);

  const mapStyles = useMemo(
    () => ({
      dark: styles?.dark ?? defaultStyles.dark,
      light: styles?.light ?? defaultStyles.light,
    }),
    [styles]
  );

  useImperativeHandle(ref, () => mapInstance as MapLibreGL.Map, [mapInstance]);

  const clearStyleTimeout = useCallback(() => {
    if (styleTimeoutRef.current) {
      clearTimeout(styleTimeoutRef.current);
      styleTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const initialStyle =
      resolvedTheme === "dark" ? mapStyles.dark : mapStyles.light;
    currentStyleRef.current = initialStyle;

    const map = new MapLibreGL.Map({
      container: containerRef.current,
      style: initialStyle,
      renderWorldCopies: false,
      attributionControl: {
        compact: true,
      },
      ...props,
    });

    const styleDataHandler = () => {
      clearStyleTimeout();
      // Delay to ensure style is fully processed before allowing layer operations
      // This is a workaround to avoid race conditions with the style loading
      // else we have to force update every layer on setStyle change
      styleTimeoutRef.current = setTimeout(() => {
        setIsStyleLoaded(true);
        if (projection) {
          map.setProjection(projection);
        }
        // Apply Chinese labels after style is loaded
        if (showChineseLabels) {
          applyChineseLabels(map);
        }
      }, 100);
    };
    const loadHandler = () => setIsLoaded(true);

    map.on("load", loadHandler);
    map.on("styledata", styleDataHandler);
    setMapInstance(map);

    return () => {
      clearStyleTimeout();
      map.off("load", loadHandler);
      map.off("styledata", styleDataHandler);
      map.remove();
      setIsLoaded(false);
      setIsStyleLoaded(false);
      setMapInstance(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapInstance || !resolvedTheme) return;

    const newStyle =
      resolvedTheme === "dark" ? mapStyles.dark : mapStyles.light;

    if (currentStyleRef.current === newStyle) return;

    clearStyleTimeout();
    currentStyleRef.current = newStyle;
    setIsStyleLoaded(false);

    mapInstance.setStyle(newStyle, { diff: true });
  }, [mapInstance, resolvedTheme, mapStyles, clearStyleTimeout]);

  const contextValue = useMemo(
    () => ({
      map: mapInstance,
      isLoaded: isLoaded && isStyleLoaded,
    }),
    [mapInstance, isLoaded, isStyleLoaded]
  );

  return (
    <MapContext.Provider value={contextValue}>
      <div ref={containerRef} className="relative w-full h-full">
        {!isLoaded && <DefaultLoader />}
        {/* SSR-safe: children render only when map is loaded on client */}
        {mapInstance && children}
      </div>
    </MapContext.Provider>
  );
});

type MarkerContextValue = {
  marker: MapLibreGL.Marker;
  map: MapLibreGL.Map | null;
};

const MarkerContext = createContext<MarkerContextValue | null>(null);

function useMarkerContext() {
  const context = useContext(MarkerContext);
  if (!context) {
    throw new Error("Marker components must be used within MapMarker");
  }
  return context;
}

type MapMarkerProps = {
  /** Longitude coordinate for marker position */
  longitude: number;
  /** Latitude coordinate for marker position */
  latitude: number;
  /** Marker subcomponents (MarkerContent, MarkerPopup, MarkerTooltip, MarkerLabel) */
  children: ReactNode;
  /** Callback when marker is clicked */
  onClick?: (e: MouseEvent) => void;
  /** Callback when mouse enters marker */
  onMouseEnter?: (e: MouseEvent) => void;
  /** Callback when mouse leaves marker */
  onMouseLeave?: (e: MouseEvent) => void;
  /** Callback when marker drag starts (requires draggable: true) */
  onDragStart?: (lngLat: { lng: number; lat: number }) => void;
  /** Callback during marker drag (requires draggable: true) */
  onDrag?: (lngLat: { lng: number; lat: number }) => void;
  /** Callback when marker drag ends (requires draggable: true) */
  onDragEnd?: (lngLat: { lng: number; lat: number }) => void;
} & Omit<MarkerOptions, "element">;

function MapMarker({
  longitude,
  latitude,
  children,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onDragStart,
  onDrag,
  onDragEnd,
  draggable = false,
  ...markerOptions
}: MapMarkerProps) {
  const { map } = useMap();

  const marker = useMemo(() => {
    const markerInstance = new MapLibreGL.Marker({
      ...markerOptions,
      element: document.createElement("div"),
      draggable,
    }).setLngLat([longitude, latitude]);

    const handleClick = (e: MouseEvent) => onClick?.(e);
    const handleMouseEnter = (e: MouseEvent) => onMouseEnter?.(e);
    const handleMouseLeave = (e: MouseEvent) => onMouseLeave?.(e);

    markerInstance.getElement()?.addEventListener("click", handleClick);
    markerInstance
      .getElement()
      ?.addEventListener("mouseenter", handleMouseEnter);
    markerInstance
      .getElement()
      ?.addEventListener("mouseleave", handleMouseLeave);

    const handleDragStart = () => {
      const lngLat = markerInstance.getLngLat();
      onDragStart?.({ lng: lngLat.lng, lat: lngLat.lat });
    };
    const handleDrag = () => {
      const lngLat = markerInstance.getLngLat();
      onDrag?.({ lng: lngLat.lng, lat: lngLat.lat });
    };
    const handleDragEnd = () => {
      const lngLat = markerInstance.getLngLat();
      onDragEnd?.({ lng: lngLat.lng, lat: lngLat.lat });
    };

    markerInstance.on("dragstart", handleDragStart);
    markerInstance.on("drag", handleDrag);
    markerInstance.on("dragend", handleDragEnd);

    return markerInstance;

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map) return;

    marker.addTo(map);

    return () => {
      marker.remove();
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  if (
    marker.getLngLat().lng !== longitude ||
    marker.getLngLat().lat !== latitude
  ) {
    marker.setLngLat([longitude, latitude]);
  }
  if (marker.isDraggable() !== draggable) {
    marker.setDraggable(draggable);
  }

  const currentOffset = marker.getOffset();
  const newOffset = markerOptions.offset ?? [0, 0];
  const [newOffsetX, newOffsetY] = Array.isArray(newOffset)
    ? newOffset
    : [newOffset.x, newOffset.y];
  if (currentOffset.x !== newOffsetX || currentOffset.y !== newOffsetY) {
    marker.setOffset(newOffset);
  }

  if (marker.getRotation() !== markerOptions.rotation) {
    marker.setRotation(markerOptions.rotation ?? 0);
  }
  if (marker.getRotationAlignment() !== markerOptions.rotationAlignment) {
    marker.setRotationAlignment(markerOptions.rotationAlignment ?? "auto");
  }
  if (marker.getPitchAlignment() !== markerOptions.pitchAlignment) {
    marker.setPitchAlignment(markerOptions.pitchAlignment ?? "auto");
  }

  return (
    <MarkerContext.Provider value={{ marker, map }}>
      {children}
    </MarkerContext.Provider>
  );
}

type MarkerContentProps = {
  /** Custom marker content. Defaults to a blue dot if not provided */
  children?: ReactNode;
  /** Additional CSS classes for the marker container */
  className?: string;
};

function MarkerContent({ children, className }: MarkerContentProps) {
  const { marker } = useMarkerContext();

  return createPortal(
    <div className={cn("relative cursor-pointer", className)}>
      {children || <DefaultMarkerIcon />}
    </div>,
    marker.getElement()
  );
}

function DefaultMarkerIcon() {
  return (
    <div className="relative h-4 w-4 rounded-full border-2 border-white bg-blue-500 shadow-lg" />
  );
}

type MarkerPopupProps = {
  /** Popup content */
  children: ReactNode;
  /** Additional CSS classes for the popup container */
  className?: string;
  /** Show a close button in the popup (default: false) */
  closeButton?: boolean;
} & Omit<PopupOptions, "className" | "closeButton">;

function MarkerPopup({
  children,
  className,
  closeButton = false,
  ...popupOptions
}: MarkerPopupProps) {
  const { marker, map } = useMarkerContext();
  const container = useMemo(() => document.createElement("div"), []);
  const prevPopupOptions = useRef(popupOptions);

  const popup = useMemo(() => {
    const popupInstance = new MapLibreGL.Popup({
      offset: 16,
      ...popupOptions,
      closeButton: false,
    })
      .setMaxWidth("none")
      .setDOMContent(container);

    return popupInstance;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map) return;

    popup.setDOMContent(container);
    marker.setPopup(popup);

    return () => {
      marker.setPopup(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  if (popup.isOpen()) {
    const prev = prevPopupOptions.current;

    if (prev.offset !== popupOptions.offset) {
      popup.setOffset(popupOptions.offset ?? 16);
    }
    if (prev.maxWidth !== popupOptions.maxWidth && popupOptions.maxWidth) {
      popup.setMaxWidth(popupOptions.maxWidth ?? "none");
    }

    prevPopupOptions.current = popupOptions;
  }

  const handleClose = () => popup.remove();

  return createPortal(
    <div
      className={cn(
        "relative rounded-md border bg-popover p-3 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95",
        className
      )}
    >
      {closeButton && (
        <button
          type="button"
          onClick={handleClose}
          className="absolute top-1 right-1 z-10 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          aria-label="Close popup"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </button>
      )}
      {children}
    </div>,
    container
  );
}

type MarkerTooltipProps = {
  /** Tooltip content */
  children: ReactNode;
  /** Additional CSS classes for the tooltip container */
  className?: string;
} & Omit<PopupOptions, "className" | "closeButton" | "closeOnClick">;

function MarkerTooltip({
  children,
  className,
  ...popupOptions
}: MarkerTooltipProps) {
  const { marker, map } = useMarkerContext();
  const container = useMemo(() => document.createElement("div"), []);
  const prevTooltipOptions = useRef(popupOptions);

  const tooltip = useMemo(() => {
    const tooltipInstance = new MapLibreGL.Popup({
      offset: 16,
      ...popupOptions,
      closeOnClick: true,
      closeButton: false,
    }).setMaxWidth("none");

    return tooltipInstance;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map) return;

    tooltip.setDOMContent(container);

    const handleMouseEnter = () => {
      tooltip.setLngLat(marker.getLngLat()).addTo(map);
    };
    const handleMouseLeave = () => tooltip.remove();

    marker.getElement()?.addEventListener("mouseenter", handleMouseEnter);
    marker.getElement()?.addEventListener("mouseleave", handleMouseLeave);

    return () => {
      marker.getElement()?.removeEventListener("mouseenter", handleMouseEnter);
      marker.getElement()?.removeEventListener("mouseleave", handleMouseLeave);
      tooltip.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  if (tooltip.isOpen()) {
    const prev = prevTooltipOptions.current;

    if (prev.offset !== popupOptions.offset) {
      tooltip.setOffset(popupOptions.offset ?? 16);
    }
    if (prev.maxWidth !== popupOptions.maxWidth && popupOptions.maxWidth) {
      tooltip.setMaxWidth(popupOptions.maxWidth ?? "none");
    }

    prevTooltipOptions.current = popupOptions;
  }

  return createPortal(
    <div
      className={cn(
        "rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md animate-in fade-in-0 zoom-in-95",
        className
      )}
    >
      {children}
    </div>,
    container
  );
}

type MarkerLabelProps = {
  /** Label text content */
  children: ReactNode;
  /** Additional CSS classes for the label */
  className?: string;
  /** Position of the label relative to the marker (default: "top") */
  position?: "top" | "bottom";
};

function MarkerLabel({
  children,
  className,
  position = "top",
}: MarkerLabelProps) {
  const positionClasses = {
    top: "bottom-full mb-1",
    bottom: "top-full mt-1",
  };

  return (
    <div
      className={cn(
        "absolute left-1/2 -translate-x-1/2 whitespace-nowrap",
        "text-[10px] font-medium text-foreground",
        positionClasses[position],
        className
      )}
    >
      {children}
    </div>
  );
}

type MapControlsProps = {
  /** Position of the controls on the map (default: "bottom-right") */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Show zoom in/out buttons (default: true) */
  showZoom?: boolean;
  /** Show compass button to reset bearing (default: false) */
  showCompass?: boolean;
  /** Show locate button to find user's location (default: false) */
  showLocate?: boolean;
  /** Show fullscreen toggle button (default: false) */
  showFullscreen?: boolean;
  /** Additional CSS classes for the controls container */
  className?: string;
  /** Callback with user coordinates when located */
  onLocate?: (coords: { longitude: number; latitude: number }) => void;
};

const positionClasses = {
  "top-left": "top-2 left-2",
  "top-right": "top-2 right-2",
  "bottom-left": "bottom-2 left-2",
  "bottom-right": "bottom-10 right-2",
};

function ControlGroup({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col rounded-md border border-border bg-background shadow-sm overflow-hidden [&>button:not(:last-child)]:border-b [&>button:not(:last-child)]:border-border">
      {children}
    </div>
  );
}

function ControlButton({
  onClick,
  label,
  children,
  disabled = false,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      type="button"
      className={cn(
        "flex items-center justify-center size-8 hover:bg-accent dark:hover:bg-accent/40 transition-colors",
        disabled && "opacity-50 pointer-events-none cursor-not-allowed"
      )}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

function MapControls({
  position = "bottom-right",
  showZoom = true,
  showCompass = false,
  showLocate = false,
  showFullscreen = false,
  className,
  onLocate,
}: MapControlsProps) {
  const { map } = useMap();
  const [waitingForLocation, setWaitingForLocation] = useState(false);

  const handleZoomIn = useCallback(() => {
    map?.zoomTo(map.getZoom() + 1, { duration: 300 });
  }, [map]);

  const handleZoomOut = useCallback(() => {
    map?.zoomTo(map.getZoom() - 1, { duration: 300 });
  }, [map]);

  const handleResetBearing = useCallback(() => {
    map?.resetNorthPitch({ duration: 300 });
  }, [map]);

  const handleLocate = useCallback(() => {
    setWaitingForLocation(true);
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = {
            longitude: pos.coords.longitude,
            latitude: pos.coords.latitude,
          };
          map?.flyTo({
            center: [coords.longitude, coords.latitude],
            zoom: 14,
            duration: 1500,
          });
          onLocate?.(coords);
          setWaitingForLocation(false);
        },
        (error) => {
          console.error("Error getting location:", error);
          setWaitingForLocation(false);
        }
      );
    }
  }, [map, onLocate]);

  const handleFullscreen = useCallback(() => {
    const container = map?.getContainer();
    if (!container) return;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      container.requestFullscreen();
    }
  }, [map]);

  return (
    <div
      className={cn(
        "absolute z-10 flex flex-col gap-1.5",
        positionClasses[position],
        className
      )}
    >
      {showZoom && (
        <ControlGroup>
          <ControlButton onClick={handleZoomIn} label="Zoom in">
            <Plus className="size-4" />
          </ControlButton>
          <ControlButton onClick={handleZoomOut} label="Zoom out">
            <Minus className="size-4" />
          </ControlButton>
        </ControlGroup>
      )}
      {showCompass && (
        <ControlGroup>
          <CompassButton onClick={handleResetBearing} />
        </ControlGroup>
      )}
      {showLocate && (
        <ControlGroup>
          <ControlButton
            onClick={handleLocate}
            label="Find my location"
            disabled={waitingForLocation}
          >
            {waitingForLocation ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Locate className="size-4" />
            )}
          </ControlButton>
        </ControlGroup>
      )}
      {showFullscreen && (
        <ControlGroup>
          <ControlButton onClick={handleFullscreen} label="Toggle fullscreen">
            <Maximize className="size-4" />
          </ControlButton>
        </ControlGroup>
      )}
    </div>
  );
}

function CompassButton({ onClick }: { onClick: () => void }) {
  const { map } = useMap();
  const compassRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!map || !compassRef.current) return;

    const compass = compassRef.current;

    const updateRotation = () => {
      const bearing = map.getBearing();
      const pitch = map.getPitch();
      compass.style.transform = `rotateX(${pitch}deg) rotateZ(${-bearing}deg)`;
    };

    map.on("rotate", updateRotation);
    map.on("pitch", updateRotation);
    updateRotation();

    return () => {
      map.off("rotate", updateRotation);
      map.off("pitch", updateRotation);
    };
  }, [map]);

  return (
    <ControlButton onClick={onClick} label="Reset bearing to north">
      <svg
        ref={compassRef}
        viewBox="0 0 24 24"
        className="size-5 transition-transform duration-200"
        style={{ transformStyle: "preserve-3d" }}
      >
        <path d="M12 2L16 12H12V2Z" className="fill-red-500" />
        <path d="M12 2L8 12H12V2Z" className="fill-red-300" />
        <path d="M12 22L16 12H12V22Z" className="fill-muted-foreground/60" />
        <path d="M12 22L8 12H12V22Z" className="fill-muted-foreground/30" />
      </svg>
    </ControlButton>
  );
}

type MapPopupProps = {
  /** Longitude coordinate for popup position */
  longitude: number;
  /** Latitude coordinate for popup position */
  latitude: number;
  /** Callback when popup is closed */
  onClose?: () => void;
  /** Popup content */
  children: ReactNode;
  /** Additional CSS classes for the popup container */
  className?: string;
  /** Show a close button in the popup (default: false) */
  closeButton?: boolean;
} & Omit<PopupOptions, "className" | "closeButton">;

function MapPopup({
  longitude,
  latitude,
  onClose,
  children,
  className,
  closeButton = false,
  ...popupOptions
}: MapPopupProps) {
  const { map } = useMap();
  const popupOptionsRef = useRef(popupOptions);
  const container = useMemo(() => document.createElement("div"), []);

  const popup = useMemo(() => {
    const popupInstance = new MapLibreGL.Popup({
      offset: 16,
      ...popupOptions,
      closeButton: false,
    })
      .setMaxWidth("none")
      .setLngLat([longitude, latitude]);

    return popupInstance;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!map) return;

    const onCloseProp = () => onClose?.();
    popup.on("close", onCloseProp);

    popup.setDOMContent(container);
    popup.addTo(map);

    return () => {
      popup.off("close", onCloseProp);
      if (popup.isOpen()) {
        popup.remove();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  if (popup.isOpen()) {
    const prev = popupOptionsRef.current;

    if (
      popup.getLngLat().lng !== longitude ||
      popup.getLngLat().lat !== latitude
    ) {
      popup.setLngLat([longitude, latitude]);
    }

    if (prev.offset !== popupOptions.offset) {
      popup.setOffset(popupOptions.offset ?? 16);
    }
    if (prev.maxWidth !== popupOptions.maxWidth && popupOptions.maxWidth) {
      popup.setMaxWidth(popupOptions.maxWidth ?? "none");
    }
    popupOptionsRef.current = popupOptions;
  }

  const handleClose = () => {
    popup.remove();
    onClose?.();
  };

  return createPortal(
    <div
      className={cn(
        "relative rounded-md border bg-popover p-3 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95",
        className
      )}
    >
      {closeButton && (
        <button
          type="button"
          onClick={handleClose}
          className="absolute top-1 right-1 z-10 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          aria-label="Close popup"
        >
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </button>
      )}
      {children}
    </div>,
    container
  );
}

type MapRouteProps = {
  /** Optional unique identifier for the route layer */
  id?: string;
  /** Array of [longitude, latitude] coordinate pairs defining the route */
  coordinates: [number, number][];
  /** Line color as CSS color value (default: "#4285F4") */
  color?: string;
  /** Line width in pixels (default: 3) */
  width?: number;
  /** Line opacity from 0 to 1 (default: 0.8) */
  opacity?: number;
  /** Dash pattern [dash length, gap length] for dashed lines */
  dashArray?: [number, number];
  /** Callback when the route line is clicked */
  onClick?: () => void;
  /** Callback when mouse enters the route line */
  onMouseEnter?: () => void;
  /** Callback when mouse leaves the route line */
  onMouseLeave?: () => void;
  /** Whether the route is interactive - shows pointer cursor on hover (default: true) */
  interactive?: boolean;
};

function MapRoute({
  id: propId,
  coordinates,
  color = "#4285F4",
  width = 3,
  opacity = 0.8,
  dashArray,
  onClick,
  onMouseEnter,
  onMouseLeave,
  interactive = true,
}: MapRouteProps) {
  const { map, isLoaded } = useMap();
  const autoId = useId();
  const id = propId ?? autoId;
  const sourceId = `route-source-${id}`;
  const layerId = `route-layer-${id}`;

  // Add source and layer on mount
  useEffect(() => {
    if (!isLoaded || !map) return;

    map.addSource(sourceId, {
      type: "geojson",
      data: {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: [] },
      },
    });

    map.addLayer({
      id: layerId,
      type: "line",
      source: sourceId,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": color,
        "line-width": width,
        "line-opacity": opacity,
        ...(dashArray && { "line-dasharray": dashArray }),
      },
    });

    return () => {
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, map]);

  // When coordinates change, update the source data
  useEffect(() => {
    if (!isLoaded || !map || coordinates.length < 2) return;

    const source = map.getSource(sourceId) as MapLibreGL.GeoJSONSource;
    if (source) {
      source.setData({
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates },
      });
    }
  }, [isLoaded, map, coordinates, sourceId]);

  useEffect(() => {
    if (!isLoaded || !map || !map.getLayer(layerId)) return;

    map.setPaintProperty(layerId, "line-color", color);
    map.setPaintProperty(layerId, "line-width", width);
    map.setPaintProperty(layerId, "line-opacity", opacity);
    if (dashArray) {
      map.setPaintProperty(layerId, "line-dasharray", dashArray);
    }
  }, [isLoaded, map, layerId, color, width, opacity, dashArray]);

  // Handle click and hover events
  useEffect(() => {
    if (!isLoaded || !map || !interactive) return;

    const handleClick = () => {
      onClick?.();
    };
    const handleMouseEnter = () => {
      map.getCanvas().style.cursor = "pointer";
      onMouseEnter?.();
    };
    const handleMouseLeave = () => {
      map.getCanvas().style.cursor = "";
      onMouseLeave?.();
    };

    map.on("click", layerId, handleClick);
    map.on("mouseenter", layerId, handleMouseEnter);
    map.on("mouseleave", layerId, handleMouseLeave);

    return () => {
      map.off("click", layerId, handleClick);
      map.off("mouseenter", layerId, handleMouseEnter);
      map.off("mouseleave", layerId, handleMouseLeave);
    };
  }, [
    isLoaded,
    map,
    layerId,
    onClick,
    onMouseEnter,
    onMouseLeave,
    interactive,
  ]);

  return null;
}

type MapClusterLayerProps<
  P extends GeoJSON.GeoJsonProperties = GeoJSON.GeoJsonProperties
> = {
  /** GeoJSON FeatureCollection data or URL to fetch GeoJSON from */
  data: string | GeoJSON.FeatureCollection<GeoJSON.Point, P>;
  /** Maximum zoom level to cluster points on (default: 14) */
  clusterMaxZoom?: number;
  /** Radius of each cluster when clustering points in pixels (default: 50) */
  clusterRadius?: number;
  /** Colors for cluster circles: [small, medium, large] based on point count (default: ["#51bbd6", "#f1f075", "#f28cb1"]) */
  clusterColors?: [string, string, string];
  /** Point count thresholds for color/size steps: [medium, large] (default: [100, 750]) */
  clusterThresholds?: [number, number];
  /** Color for unclustered individual points (default: "#3b82f6") */
  pointColor?: string;
  /** Callback when an unclustered point is clicked */
  onPointClick?: (
    feature: GeoJSON.Feature<GeoJSON.Point, P>,
    coordinates: [number, number]
  ) => void;
  /** Callback when a cluster is clicked. If not provided, zooms into the cluster */
  onClusterClick?: (
    clusterId: number,
    coordinates: [number, number],
    pointCount: number
  ) => void;
};

function MapClusterLayer<
  P extends GeoJSON.GeoJsonProperties = GeoJSON.GeoJsonProperties
>({
  data,
  clusterMaxZoom = 14,
  clusterRadius = 50,
  clusterColors = ["#51bbd6", "#f1f075", "#f28cb1"],
  clusterThresholds = [100, 750],
  pointColor = "#3b82f6",
  onPointClick,
  onClusterClick,
}: MapClusterLayerProps<P>) {
  const { map, isLoaded } = useMap();
  const id = useId();
  const sourceId = `cluster-source-${id}`;
  const clusterLayerId = `clusters-${id}`;
  const clusterCountLayerId = `cluster-count-${id}`;
  const unclusteredLayerId = `unclustered-point-${id}`;

  const stylePropsRef = useRef({
    clusterColors,
    clusterThresholds,
    pointColor,
  });

  // Add source and layers on mount
  useEffect(() => {
    if (!isLoaded || !map) return;

    // Add clustered GeoJSON source
    map.addSource(sourceId, {
      type: "geojson",
      data,
      cluster: true,
      clusterMaxZoom,
      clusterRadius,
    });

    // Add cluster circles layer
    map.addLayer({
      id: clusterLayerId,
      type: "circle",
      source: sourceId,
      filter: ["has", "point_count"],
      paint: {
        "circle-color": [
          "step",
          ["get", "point_count"],
          clusterColors[0],
          clusterThresholds[0],
          clusterColors[1],
          clusterThresholds[1],
          clusterColors[2],
        ],
        "circle-radius": [
          "step",
          ["get", "point_count"],
          20,
          clusterThresholds[0],
          30,
          clusterThresholds[1],
          40,
        ],
      },
    });

    // Add cluster count text layer
    map.addLayer({
      id: clusterCountLayerId,
      type: "symbol",
      source: sourceId,
      filter: ["has", "point_count"],
      layout: {
        "text-field": "{point_count_abbreviated}",
        "text-size": 12,
      },
      paint: {
        "text-color": "#fff",
      },
    });

    // Add unclustered point layer
    map.addLayer({
      id: unclusteredLayerId,
      type: "circle",
      source: sourceId,
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": pointColor,
        "circle-radius": 6,
      },
    });

    return () => {
      try {
        if (map.getLayer(clusterCountLayerId))
          map.removeLayer(clusterCountLayerId);
        if (map.getLayer(unclusteredLayerId))
          map.removeLayer(unclusteredLayerId);
        if (map.getLayer(clusterLayerId)) map.removeLayer(clusterLayerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, map, sourceId]);

  // Update source data when data prop changes (only for non-URL data)
  useEffect(() => {
    if (!isLoaded || !map || typeof data === "string") return;

    const source = map.getSource(sourceId) as MapLibreGL.GeoJSONSource;
    if (source) {
      source.setData(data);
    }
  }, [isLoaded, map, data, sourceId]);

  // Update layer styles when props change
  useEffect(() => {
    if (!isLoaded || !map) return;

    const prev = stylePropsRef.current;
    const colorsChanged =
      prev.clusterColors !== clusterColors ||
      prev.clusterThresholds !== clusterThresholds;

    // Update cluster layer colors and sizes
    if (map.getLayer(clusterLayerId) && colorsChanged) {
      map.setPaintProperty(clusterLayerId, "circle-color", [
        "step",
        ["get", "point_count"],
        clusterColors[0],
        clusterThresholds[0],
        clusterColors[1],
        clusterThresholds[1],
        clusterColors[2],
      ]);
      map.setPaintProperty(clusterLayerId, "circle-radius", [
        "step",
        ["get", "point_count"],
        20,
        clusterThresholds[0],
        30,
        clusterThresholds[1],
        40,
      ]);
    }

    // Update unclustered point layer color
    if (map.getLayer(unclusteredLayerId) && prev.pointColor !== pointColor) {
      map.setPaintProperty(unclusteredLayerId, "circle-color", pointColor);
    }

    stylePropsRef.current = { clusterColors, clusterThresholds, pointColor };
  }, [
    isLoaded,
    map,
    clusterLayerId,
    unclusteredLayerId,
    clusterColors,
    clusterThresholds,
    pointColor,
  ]);

  // Handle click events
  useEffect(() => {
    if (!isLoaded || !map) return;

    // Cluster click handler - zoom into cluster
    const handleClusterClick = async (
      e: MapLibreGL.MapMouseEvent & {
        features?: MapLibreGL.MapGeoJSONFeature[];
      }
    ) => {
      const features = map.queryRenderedFeatures(e.point, {
        layers: [clusterLayerId],
      });
      if (!features.length) return;

      const feature = features[0];
      const clusterId = feature.properties?.cluster_id as number;
      const pointCount = feature.properties?.point_count as number;
      const coordinates = (feature.geometry as GeoJSON.Point).coordinates as [
        number,
        number
      ];

      if (onClusterClick) {
        onClusterClick(clusterId, coordinates, pointCount);
      } else {
        // Default behavior: zoom to cluster expansion zoom
        const source = map.getSource(sourceId) as MapLibreGL.GeoJSONSource;
        const zoom = await source.getClusterExpansionZoom(clusterId);
        map.easeTo({
          center: coordinates,
          zoom,
        });
      }
    };

    // Unclustered point click handler
    const handlePointClick = (
      e: MapLibreGL.MapMouseEvent & {
        features?: MapLibreGL.MapGeoJSONFeature[];
      }
    ) => {
      if (!onPointClick || !e.features?.length) return;

      const feature = e.features[0];
      const coordinates = (
        feature.geometry as GeoJSON.Point
      ).coordinates.slice() as [number, number];

      // Handle world copies
      while (Math.abs(e.lngLat.lng - coordinates[0]) > 180) {
        coordinates[0] += e.lngLat.lng > coordinates[0] ? 360 : -360;
      }

      onPointClick(
        feature as unknown as GeoJSON.Feature<GeoJSON.Point, P>,
        coordinates
      );
    };

    // Cursor style handlers
    const handleMouseEnterCluster = () => {
      map.getCanvas().style.cursor = "pointer";
    };
    const handleMouseLeaveCluster = () => {
      map.getCanvas().style.cursor = "";
    };
    const handleMouseEnterPoint = () => {
      if (onPointClick) {
        map.getCanvas().style.cursor = "pointer";
      }
    };
    const handleMouseLeavePoint = () => {
      map.getCanvas().style.cursor = "";
    };

    map.on("click", clusterLayerId, handleClusterClick);
    map.on("click", unclusteredLayerId, handlePointClick);
    map.on("mouseenter", clusterLayerId, handleMouseEnterCluster);
    map.on("mouseleave", clusterLayerId, handleMouseLeaveCluster);
    map.on("mouseenter", unclusteredLayerId, handleMouseEnterPoint);
    map.on("mouseleave", unclusteredLayerId, handleMouseLeavePoint);

    return () => {
      map.off("click", clusterLayerId, handleClusterClick);
      map.off("click", unclusteredLayerId, handlePointClick);
      map.off("mouseenter", clusterLayerId, handleMouseEnterCluster);
      map.off("mouseleave", clusterLayerId, handleMouseLeaveCluster);
      map.off("mouseenter", unclusteredLayerId, handleMouseEnterPoint);
      map.off("mouseleave", unclusteredLayerId, handleMouseLeavePoint);
    };
  }, [
    isLoaded,
    map,
    clusterLayerId,
    unclusteredLayerId,
    sourceId,
    onClusterClick,
    onPointClick,
  ]);
  return null;
}

// 注意：导出语句已移至文件末尾，包含 MapCustomColorEditor 和 ColorPalette 类型

// ============================================================
// 地图颜色主题系统 (Map Color Theme System)
// ============================================================

/** 主题色板结构 */
type ColorPalette = {
  /** 背景色 */
  background: string;
  /** 水域色 */
  water: string;
  /** 土地/公园色 */
  land: string;
  /** 建筑色 */
  building: string;
  /** 道路色 */
  road: string;
  /** 边界线色 */
  boundary: string;
  /** 文字色 */
  text: string;
  /** 文字光晕色 */
  textHalo: string;
  /** 主题按钮色 */
  accent: string;
};

/** 暖色调色板 - 用户原始色系 */
const WARM_COLOR_PALETTE: ColorPalette = {
  background: "#2A0001",
  water: "#852616",
  land: "#852616",
  building: "#DA7134",
  road: "#E89154",
  boundary: "#DA7134",
  text: "#FFD5A9",
  textHalo: "#2A0001",
  accent: "#DA7134",
};

/** 日落色板 - Sunset 效果 */
const SUNSET_COLOR_PALETTE: ColorPalette = {
  background: "#1C1018",
  water: "#4A2C3A",
  land: "#6B4A3A",
  building: "#D97B4A",
  road: "#E8A87A",
  boundary: "#C45C26",
  text: "#FFE4C4",
  textHalo: "#1C1018",
  accent: "#D97B4A",
};

/** 大地色板 - Terracotta Earth 效果 */
const TERRACOTTA_COLOR_PALETTE: ColorPalette = {
  background: "#2C1810",
  water: "#3D2B22",
  land: "#5C3D2E",
  building: "#B87C4C",
  road: "#D4A574",
  boundary: "#C45C26",
  text: "#F5DEB3",
  textHalo: "#2C1810",
  accent: "#B87C4C",
};

/** 所有主题色板映射 */
const THEME_PALETTES: Record<Exclude<ColorTheme, "original">, ColorPalette> = {
  warm: WARM_COLOR_PALETTE,
  sunset: SUNSET_COLOR_PALETTE,
  terracotta: TERRACOTTA_COLOR_PALETTE,
};

/** 主题显示名称 */
const THEME_LABELS: Record<ColorTheme, string> = {
  original: "原色",
  warm: "暖色",
  sunset: "日落",
  terracotta: "大地",
};

type ColorTheme = "original" | "warm" | "sunset" | "terracotta";

type MapColorThemeToggleProps = {
  /** 当前选中的颜色主题 */
  value: ColorTheme;
  /** 主题变更回调 */
  onChange: (theme: ColorTheme) => void;
  /** 控件位置 (default: "bottom-left") */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** 额外的 CSS 类名 */
  className?: string;
};

/**
 * 保存的原始属性结构
 * 2026 最佳实践：仅保存被修改的属性，而非整个样式
 */
type SavedPaintProperty = {
  layerId: string;
  property: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: any;
};

/**
 * 地图颜色主题切换组件
 * 支持四种主题：原色、暖色、日落、大地
 * 
 * 2026 最佳实践实现：
 * - 使用 setPaintProperty 逐层修改颜色
 * - 仅保存被修改的属性，恢复时逆向还原
 * - 避免 setStyle 重载整个样式导致的闪烁
 */
function MapColorThemeToggle({
  value,
  onChange,
  position = "bottom-left",
  className,
}: MapColorThemeToggleProps) {
  const { map, isLoaded } = useMap();
  const appliedThemeRef = useRef<ColorTheme | null>(null);
  // 保存被修改的原始属性列表（轻量级方案）
  const savedPropertiesRef = useRef<SavedPaintProperty[]>([]);
  // 标记是否已初始化
  const initializedRef = useRef(false);

  // 通用主题应用函数
  const applyTheme = useCallback((mapInstance: MapLibreGL.Map, palette: ColorPalette) => {
    const style = mapInstance.getStyle();
    if (!style?.layers) return;

    // 如果当前已应用非 original 主题，先恢复
    if (savedPropertiesRef.current.length > 0) {
      const properties = [...savedPropertiesRef.current].reverse();
      for (const { layerId, property, value: originalValue } of properties) {
        try {
          if (mapInstance.getLayer(layerId)) {
            mapInstance.setPaintProperty(layerId, property, originalValue);
          }
        } catch {
          // 忽略
        }
      }
    }

    // 清空之前保存的属性
    savedPropertiesRef.current = [];

    // 辅助函数：安全地设置属性并保存原始值
    const safePaintProperty = (layerId: string, property: string, newValue: string) => {
      try {
        const currentValue = mapInstance.getPaintProperty(layerId, property);
        savedPropertiesRef.current.push({
          layerId,
          property,
          value: currentValue,
        });
        mapInstance.setPaintProperty(layerId, property, newValue);
      } catch {
        // 忽略不支持的属性
      }
    };

    style.layers.forEach((layer) => {
      // 背景层
      if (layer.type === "background") {
        safePaintProperty(layer.id, "background-color", palette.background);
      }

      // 水域
      if (layer.type === "fill" && (layer.id.includes("water") || layer["source-layer"]?.includes("water"))) {
        safePaintProperty(layer.id, "fill-color", palette.water);
      }

      // 土地/地块
      if (layer.type === "fill" && (
        layer.id.includes("land") ||
        layer.id.includes("park") ||
        layer["source-layer"]?.includes("landuse") ||
        layer["source-layer"]?.includes("landcover")
      )) {
        safePaintProperty(layer.id, "fill-color", palette.land);
      }

      // 建筑
      if (layer.type === "fill" && layer.id.includes("building")) {
        safePaintProperty(layer.id, "fill-color", palette.building);
      }

      // 道路线条
      if (layer.type === "line" && (
        layer.id.includes("road") ||
        layer.id.includes("street") ||
        layer.id.includes("highway") ||
        layer.id.includes("tunnel") ||
        layer.id.includes("bridge") ||
        layer["source-layer"]?.includes("transportation")
      )) {
        safePaintProperty(layer.id, "line-color", palette.road);
      }

      // 边界线
      if (layer.type === "line" && (
        layer.id.includes("boundary") ||
        layer.id.includes("admin") ||
        layer["source-layer"]?.includes("boundary")
      )) {
        safePaintProperty(layer.id, "line-color", palette.boundary);
      }

      // 文字标签
      if (layer.type === "symbol") {
        safePaintProperty(layer.id, "text-color", palette.text);
        safePaintProperty(layer.id, "text-halo-color", palette.textHalo);
      }
    });
  }, []);

  // 恢复原色：逆向还原保存的属性
  const restoreOriginal = useCallback((mapInstance: MapLibreGL.Map) => {
    const properties = [...savedPropertiesRef.current].reverse();

    for (const { layerId, property, value: originalValue } of properties) {
      try {
        if (mapInstance.getLayer(layerId)) {
          mapInstance.setPaintProperty(layerId, property, originalValue);
        }
      } catch {
        // 忽略恢复失败的属性
      }
    }

    savedPropertiesRef.current = [];
  }, []);

  // 当主题变化时应用/恢复
  useEffect(() => {
    if (!isLoaded || !map) return;

    // 首次加载时标记初始化完成
    if (!initializedRef.current) {
      initializedRef.current = true;
      appliedThemeRef.current = "original";
      // 如果初始值不是 original，则延迟应用
      if (value !== "original") {
        const timer = setTimeout(() => {
          applyTheme(map, THEME_PALETTES[value]);
          appliedThemeRef.current = value;
        }, 300);
        return () => clearTimeout(timer);
      }
      return;
    }

    // 避免重复应用相同主题
    if (appliedThemeRef.current === value) return;

    if (value === "original") {
      restoreOriginal(map);
      appliedThemeRef.current = "original";
    } else {
      applyTheme(map, THEME_PALETTES[value]);
      appliedThemeRef.current = value;
    }
  }, [isLoaded, map, value, applyTheme, restoreOriginal]);

  // 主题按钮配置
  const themes: ColorTheme[] = ["original", "warm", "sunset", "terracotta"];

  return (
    <div
      className={cn(
        "absolute z-10",
        positionClasses[position],
        className
      )}
    >
      <div className="flex rounded-full border border-border bg-background/95 backdrop-blur-sm shadow-lg overflow-hidden">
        {themes.map((theme) => {
          const isActive = value === theme;
          const palette = theme !== "original" ? THEME_PALETTES[theme] : null;

          return (
            <button
              key={theme}
              type="button"
              onClick={() => onChange(theme)}
              className={cn(
                "px-2.5 py-1.5 text-xs font-medium transition-all duration-200 flex items-center gap-1",
                isActive
                  ? theme === "original"
                    ? "bg-foreground text-background"
                    : "text-white"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
              style={isActive && palette ? { backgroundColor: palette.accent } : undefined}
            >
              {palette && (
                <span
                  className="size-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: palette.accent }}
                />
              )}
              {THEME_LABELS[theme]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================
// 自定义颜色编辑器 (Custom Color Editor)
// ============================================================

/** 默认颜色配置（深色主题） */
const DEFAULT_CUSTOM_PALETTE: ColorPalette = {
  background: "#1a1a1a",
  water: "#2d3e50",
  land: "#2e2e2e",
  building: "#4a4a4a",
  road: "#6a6a6a",
  boundary: "#555555",
  text: "#e0e0e0",
  textHalo: "#1a1a1a",
  accent: "#4a90d9",
};

/** 颜色配置项标签 */
const COLOR_LABELS: Record<keyof ColorPalette, string> = {
  background: "背景色",
  water: "水域色",
  land: "土地色",
  building: "建筑色",
  road: "道路色",
  boundary: "边界线",
  text: "文字色",
  textHalo: "文字光晕",
  accent: "主题色",
};

// ============================================================
// 颜色配置保存功能 (Saved Palettes)
// ============================================================

/** 保存的配色方案类型 */
type SavedPalette = {
  id: string;
  name: string;
  palette: ColorPalette;
  createdAt: number;
};

const LOCAL_STORAGE_KEY = "map-custom-palettes";
const MAX_SAVED_PALETTES = 5;

/** 生成简单的唯一 ID */
function generateId() {
  return Math.random().toString(36).substring(2, 9);
}

/** 管理已保存配色方案的 hook */
function useSavedPalettes() {
  const [savedPalettes, setSavedPalettes] = useState<SavedPalette[]>([]);

  // 从 localStorage 读取
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (stored) {
        setSavedPalettes(JSON.parse(stored));
      }
    } catch {
      // Ignore parse errors
    }
  }, []);

  // 保存到 localStorage
  const persistToStorage = useCallback((palettes: SavedPalette[]) => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(palettes));
    } catch {
      // Ignore storage errors
    }
  }, []);

  // 添加新配色
  const addPalette = useCallback(
    (name: string, palette: ColorPalette): boolean => {
      if (savedPalettes.length >= MAX_SAVED_PALETTES) {
        return false;
      }
      const newPalette: SavedPalette = {
        id: generateId(),
        name,
        palette,
        createdAt: Date.now(),
      };
      const updated = [...savedPalettes, newPalette];
      setSavedPalettes(updated);
      persistToStorage(updated);
      return true;
    },
    [savedPalettes, persistToStorage]
  );

  // 删除配色
  const removePalette = useCallback(
    (id: string) => {
      const updated = savedPalettes.filter((p) => p.id !== id);
      setSavedPalettes(updated);
      persistToStorage(updated);
    },
    [savedPalettes, persistToStorage]
  );

  const canSave = savedPalettes.length < MAX_SAVED_PALETTES;

  return { savedPalettes, addPalette, removePalette, canSave, maxCount: MAX_SAVED_PALETTES };
}

type MapCustomColorEditorProps = {
  /** 当前颜色配置 */
  value: ColorPalette;
  /** 颜色变更回调 */
  onChange: (palette: ColorPalette) => void;
  /** 控件位置 */
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** 额外的 CSS 类名 */
  className?: string;
};

/**
 * 自定义颜色编辑器组件
 * 允许用户自定义所有 9 个颜色属性并实时预览
 * 支持保存、加载和删除配色方案（最多 5 个）
 */
function MapCustomColorEditor({
  value,
  onChange,
  position = "bottom-left",
  className,
}: MapCustomColorEditorProps) {
  const { map, isLoaded } = useMap();
  const appliedRef = useRef(false);
  const savedPropertiesRef = useRef<SavedPaintProperty[]>([]);
  const { savedPalettes, addPalette, removePalette, canSave, maxCount } = useSavedPalettes();
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [saveName, setSaveName] = useState("");

  // 应用自定义颜色到地图
  const applyCustomColors = useCallback((mapInstance: MapLibreGL.Map, palette: ColorPalette) => {
    const style = mapInstance.getStyle();
    if (!style?.layers) return;

    // 如果已应用过自定义颜色，先恢复
    if (savedPropertiesRef.current.length > 0) {
      const properties = [...savedPropertiesRef.current].reverse();
      for (const { layerId, property, value: originalValue } of properties) {
        try {
          if (mapInstance.getLayer(layerId)) {
            mapInstance.setPaintProperty(layerId, property, originalValue);
          }
        } catch {
          // 忽略
        }
      }
    }

    savedPropertiesRef.current = [];

    // 辅助函数：安全地设置属性并保存原始值
    const safePaintProperty = (layerId: string, property: string, newValue: string) => {
      try {
        const currentValue = mapInstance.getPaintProperty(layerId, property);
        savedPropertiesRef.current.push({
          layerId,
          property,
          value: currentValue,
        });
        mapInstance.setPaintProperty(layerId, property, newValue);
      } catch {
        // 忽略不支持的属性
      }
    };

    style.layers.forEach((layer) => {
      if (layer.type === "background") {
        safePaintProperty(layer.id, "background-color", palette.background);
      }

      if (layer.type === "fill" && (layer.id.includes("water") || layer["source-layer"]?.includes("water"))) {
        safePaintProperty(layer.id, "fill-color", palette.water);
      }

      if (layer.type === "fill" && (
        layer.id.includes("land") ||
        layer.id.includes("park") ||
        layer["source-layer"]?.includes("landuse") ||
        layer["source-layer"]?.includes("landcover")
      )) {
        safePaintProperty(layer.id, "fill-color", palette.land);
      }

      if (layer.type === "fill" && layer.id.includes("building")) {
        safePaintProperty(layer.id, "fill-color", palette.building);
      }

      if (layer.type === "line" && (
        layer.id.includes("road") ||
        layer.id.includes("street") ||
        layer.id.includes("highway") ||
        layer.id.includes("tunnel") ||
        layer.id.includes("bridge") ||
        layer["source-layer"]?.includes("transportation")
      )) {
        safePaintProperty(layer.id, "line-color", palette.road);
      }

      if (layer.type === "line" && (
        layer.id.includes("boundary") ||
        layer.id.includes("admin") ||
        layer["source-layer"]?.includes("boundary")
      )) {
        safePaintProperty(layer.id, "line-color", palette.boundary);
      }

      if (layer.type === "symbol") {
        safePaintProperty(layer.id, "text-color", palette.text);
        safePaintProperty(layer.id, "text-halo-color", palette.textHalo);
      }
    });

    appliedRef.current = true;
  }, []);

  // 恢复原始颜色
  const restoreOriginal = useCallback((mapInstance: MapLibreGL.Map) => {
    const properties = [...savedPropertiesRef.current].reverse();

    for (const { layerId, property, value: originalValue } of properties) {
      try {
        if (mapInstance.getLayer(layerId)) {
          mapInstance.setPaintProperty(layerId, property, originalValue);
        }
      } catch {
        // 忽略
      }
    }

    savedPropertiesRef.current = [];
    appliedRef.current = false;
  }, []);

  // 当颜色值变化时应用
  useEffect(() => {
    if (!isLoaded || !map) return;

    // 延迟应用确保地图样式已加载
    const timer = setTimeout(() => {
      applyCustomColors(map, value);
    }, 100);

    return () => clearTimeout(timer);
  }, [isLoaded, map, value, applyCustomColors]);

  // 处理单个颜色变更
  const handleColorChange = (key: keyof ColorPalette, color: string) => {
    onChange({ ...value, [key]: color });
  };

  // 重置为默认
  const handleReset = () => {
    if (map && isLoaded) {
      restoreOriginal(map);
    }
    onChange(DEFAULT_CUSTOM_PALETTE);
  };

  // 复制配置到剪贴板
  const handleCopy = async () => {
    const config = JSON.stringify(value, null, 2);
    await navigator.clipboard.writeText(config);
  };

  // 保存当前配色
  const handleSave = () => {
    if (!saveName.trim()) return;
    const success = addPalette(saveName.trim(), value);
    if (success) {
      setSaveName("");
      setShowSaveDialog(false);
    }
  };

  // 加载已保存配色
  const handleLoad = (palette: ColorPalette) => {
    onChange(palette);
  };

  const colorKeys = Object.keys(COLOR_LABELS) as (keyof ColorPalette)[];

  return (
    <div
      className={cn(
        "absolute z-10",
        positionClasses[position],
        className
      )}
    >
      <div className="bg-background/95 backdrop-blur-sm rounded-lg border shadow-lg p-3 w-72">
        {/* 标题栏 */}
        <div className="flex items-center justify-between mb-3">
          <span className="text-sm font-medium">自定义配色</span>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={handleCopy}
              className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent rounded transition-colors"
              title="复制配置"
            >
              复制
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent rounded transition-colors"
              title="重置"
            >
              重置
            </button>
          </div>
        </div>

        {/* 颜色编辑器 */}
        <div className="space-y-2 mb-3">
          {colorKeys.map((key) => (
            <div key={key} className="flex items-center gap-2">
              <input
                type="color"
                value={value[key]}
                onChange={(e) => handleColorChange(key, e.target.value)}
                className="w-7 h-7 rounded cursor-pointer border-0 p-0"
              />
              <span className="text-xs text-muted-foreground flex-1">
                {COLOR_LABELS[key]}
              </span>
              <input
                type="text"
                value={value[key]}
                onChange={(e) => handleColorChange(key, e.target.value)}
                className="w-20 px-1.5 py-0.5 text-xs font-mono bg-muted rounded border-0 focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          ))}
        </div>

        {/* 分隔线 */}
        <div className="border-t my-3" />

        {/* 保存按钮 / 保存对话框 */}
        {showSaveDialog ? (
          <div className="flex gap-2 mb-3">
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSave()}
              placeholder="输入名称..."
              className="flex-1 px-2 py-1 text-xs rounded border bg-background focus:outline-none focus:ring-1 focus:ring-ring"
              autoFocus
            />
            <button
              type="button"
              onClick={handleSave}
              disabled={!saveName.trim()}
              className="px-2 py-1 text-xs bg-primary text-primary-foreground rounded hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              确定
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSaveDialog(false);
                setSaveName("");
              }}
              className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:bg-accent rounded transition-colors"
            >
              取消
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowSaveDialog(true)}
            disabled={!canSave}
            className="w-full px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors mb-3"
            title={canSave ? "保存当前配色" : `最多保存 ${maxCount} 个配色`}
          >
            {canSave ? "保存当前配色" : `已达上限 (${maxCount}/${maxCount})`}
          </button>
        )}

        {/* 已保存配色列表 */}
        {savedPalettes.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground mb-1">
              已保存 ({savedPalettes.length}/{maxCount})
            </div>
            {savedPalettes.map((saved) => (
              <div
                key={saved.id}
                className="flex items-center gap-2 group"
              >
                {/* 颜色预览条 */}
                <div className="flex gap-0.5">
                  <span
                    className="w-2 h-4 rounded-sm"
                    style={{ backgroundColor: saved.palette.background }}
                  />
                  <span
                    className="w-2 h-4 rounded-sm"
                    style={{ backgroundColor: saved.palette.water }}
                  />
                  <span
                    className="w-2 h-4 rounded-sm"
                    style={{ backgroundColor: saved.palette.land }}
                  />
                  <span
                    className="w-2 h-4 rounded-sm"
                    style={{ backgroundColor: saved.palette.accent }}
                  />
                </div>
                {/* 名称和加载按钮 */}
                <button
                  type="button"
                  onClick={() => handleLoad(saved.palette)}
                  className="flex-1 text-left text-xs text-muted-foreground hover:text-foreground transition-colors truncate"
                  title={`加载「${saved.name}」`}
                >
                  {saved.name}
                </button>
                {/* 删除按钮 */}
                <button
                  type="button"
                  onClick={() => removePalette(saved.id)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground hover:text-destructive transition-all"
                  title="删除"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export {
  Map,
  MapMarker,
  MarkerContent,
  MarkerPopup,
  MarkerTooltip,
  MarkerLabel,
  MapPopup,
  MapControls,
  MapRoute,
  MapClusterLayer,
  MapColorThemeToggle,
  MapCustomColorEditor,
  DEFAULT_CUSTOM_PALETTE,
  useMap,
};

export type { MapRef, ColorPalette };

