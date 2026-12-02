import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { LucideIcon } from "lucide-react";
import {
  Camera,
  Settings2,
  Info,
  Image,
  FolderOpen,
  Copy,
  ChevronRight,
  Monitor,
  Keyboard,
  Save,
  Check,
  Zap,
  Clock3,
  Trash2,
  Moon,
  HardDrive,
  X,
  ArrowLeft,
  History,
  RotateCcw,
  RotateCw,
  Crop,
  Undo2,
  Redo2,
  Scissors,
  Minimize2,
  Maximize2,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { register, unregister } from "@tauri-apps/plugin-global-shortcut";
import { open } from "@tauri-apps/plugin-dialog";
import "./App.css";

type Page = "home" | "settings" | "about";

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type Point = {
  x: number;
  y: number;
};

type HistoryItem = {
  id: string;
  name: string;
  createdAt: number;
  format: string;
  width: number;
  height: number;
  fileName: string;
  thumbnail: string;
};

type SettingRowProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  children: React.ReactNode;
};

const appWindow = getCurrentWindow();

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      className={`toggle ${checked ? "active" : ""}`}
      onClick={() => onChange(!checked)}
      type="button"
      role="switch"
      aria-checked={checked}
    >
      <span />
    </button>
  );
}

function SettingRow({
  icon: Icon,
  title,
  description,
  children,
}: SettingRowProps) {
  return (
    <div className="setting-row">
      <div className="setting-row-icon">
        <Icon size={16} strokeWidth={1.8} />
      </div>
      <div className="setting-info">
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function makeRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function getPoint(
  event: React.PointerEvent<HTMLElement>,
): Point {
  const bounds = event.currentTarget.getBoundingClientRect();

  return {
    x: Math.max(0, Math.min(event.clientX - bounds.left, bounds.width)),
    y: Math.max(0, Math.min(event.clientY - bounds.top, bounds.height)),
  };
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = source;
  });
}

async function cropImage(
  source: string,
  rect: Rect,
  bounds: DOMRect,
): Promise<string> {
  const image = await loadImage(source);

  const scaleX = image.naturalWidth / bounds.width;
  const scaleY = image.naturalHeight / bounds.height;

  const sx = Math.max(0, Math.round(rect.x * scaleX));
  const sy = Math.max(0, Math.round(rect.y * scaleY));
  const sw = Math.min(
    image.naturalWidth - sx,
    Math.round(rect.width * scaleX),
  );
  const sh = Math.min(
    image.naturalHeight - sy,
    Math.round(rect.height * scaleY),
  );

  if (sw < 2 || sh < 2) {
    throw new Error("Выделенная область слишком маленькая");
  }

  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("Не удалось создать холст");

  context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);

  return canvas.toDataURL("image/png");
}

async function blurImage(
  source: string,
  rect: Rect,
  bounds: DOMRect,
  strength: number,
): Promise<string> {
  const image = await loadImage(source);

  const scaleX = image.naturalWidth / bounds.width;
  const scaleY = image.naturalHeight / bounds.height;

  const sx = Math.max(0, Math.round(rect.x * scaleX));
  const sy = Math.max(0, Math.round(rect.y * scaleY));
  const sw = Math.min(image.naturalWidth - sx, Math.round(rect.width * scaleX));
  const sh = Math.min(image.naturalHeight - sy, Math.round(rect.height * scaleY));

  if (sw < 2 || sh < 2) {
    throw new Error("Выделенная область слишком маленькая");
  }

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("Не удалось создать холст");

  context.drawImage(image, 0, 0);

  context.save();
  context.beginPath();
  context.rect(sx, sy, sw, sh);
  context.clip();
  context.filter = `blur(${Math.max(1, Math.round(strength * Math.min(scaleX, scaleY)))}px)`;
  context.drawImage(image, 0, 0);
  context.restore();

  return canvas.toDataURL("image/png");
}

async function rotateImage(source: string): Promise<string> {
  const image = await loadImage(source);
  const canvas = document.createElement("canvas");

  canvas.width = image.naturalHeight;
  canvas.height = image.naturalWidth;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("Не удалось создать холст");

  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(Math.PI / 2);
  context.drawImage(
    image,
    -image.naturalWidth / 2,
    -image.naturalHeight / 2,
  );

  return canvas.toDataURL("image/png");
}

function base64FromDataUrl(dataUrl: string): string {
  return dataUrl.split(",")[1] ?? "";
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const miniWindowButtonStyle: React.CSSProperties = {
  width: 25,
  height: 25,
  padding: 0,
  border: "1px solid #37373C",
  borderRadius: 7,
  display: "grid",
  placeItems: "center",
  color: "#B7B7BE",
  background: "#252528",
  cursor: "pointer",
};

function App() {
  const [page, setPage] = useState<Page>("home");

  const [savePath, setSavePath] = useState("Niyin Shots");
  const [format, setFormat] = useState("PNG");
  const [autoCopy, setAutoCopy] = useState(true);
  const [showToolbar, setShowToolbar] = useState(true);
  const [saveHistory, setSaveHistory] = useState(true);
  const [startMinimized, setStartMinimized] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [miniMode, setMiniMode] = useState(false);

  const [notification, setNotification] = useState("");
  const [isCapturing, setIsCapturing] = useState(false);

  const [screenImage, setScreenImage] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selection, setSelection] = useState<Rect | null>(null);

  const [preview, setPreview] = useState<string | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [cropSelection, setCropSelection] = useState<Rect | null>(null);
  const [blurMode, setBlurMode] = useState(false);
  const [blurSelection, setBlurSelection] = useState<Rect | null>(null);
  const [blurStrength, setBlurStrength] = useState(8);

  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);

  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);

  useEffect(() => {
    const elements = [
      document.documentElement,
      document.body,
      document.getElementById("root"),
    ].filter((element): element is HTMLElement => element instanceof HTMLElement);

    const previous = elements.map((element) => ({
      element,
      minWidth: element.style.minWidth,
      minHeight: element.style.minHeight,
    }));

    if (miniMode) {
      elements.forEach((element) => {
        element.style.minWidth = "0";
        element.style.minHeight = "0";
      });
    }

    return () => {
      previous.forEach(({ element, minWidth, minHeight }) => {
        element.style.minWidth = minWidth;
        element.style.minHeight = minHeight;
      });
    };
  }, [miniMode]);

  const screenAreaRef = useRef<HTMLDivElement>(null);
  const previewAreaRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<Point | null>(null);
  const cropStartRef = useRef<Point | null>(null);
  const blurStartRef = useRef<Point | null>(null);
  const captureLock = useRef(false);
  const startCaptureRef = useRef<() => void>(() => {});

  const notify = useCallback((message: string) => {
    setNotification(message);
    window.setTimeout(() => setNotification(""), 3000);
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const items = await invoke<HistoryItem[]>("load_history");
      setHistoryItems(items);
    } catch (error) {
      console.error("History error:", error);
    }
  }, []);

  useEffect(() => {
    refreshHistory();

    try {
      const saved = localStorage.getItem("snap-settings");

      if (saved) {
        const settings = JSON.parse(saved);

        setSavePath(settings.savePath ?? "Niyin Shots");
        setFormat(settings.format ?? "PNG");
        setAutoCopy(settings.autoCopy ?? true);
        setShowToolbar(settings.showToolbar ?? true);
        setSaveHistory(settings.saveHistory ?? true);
        setStartMinimized(settings.startMinimized ?? false);
      }
    } catch (error) {
      console.error("Settings load error:", error);
    } finally {
      // Не даём начальному состоянию перезаписать настройки до их загрузки.
      setSettingsLoaded(true);
    }
  }, [refreshHistory]);

  useEffect(() => {
    if (!settingsLoaded) return;

    try {
      localStorage.setItem(
        "snap-settings",
        JSON.stringify({
          savePath,
          format,
          autoCopy,
          showToolbar,
          saveHistory,
          startMinimized,
        }),
      );
    } catch (error) {
      console.error("Settings save error:", error);
      notify("Не удалось сохранить настройки");
    }
  }, [
    settingsLoaded,
    savePath,
    format,
    autoCopy,
    showToolbar,
    saveHistory,
    startMinimized,
    notify,
  ]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void appWindow.onCloseRequested((event) => {
      if (startMinimized) {
        event.preventDefault();
        void appWindow.hide();
      }
    }).then((stopListening) => {
      if (disposed) {
        stopListening();
      } else {
        unlisten = stopListening;
      }
    }).catch((error) => {
      console.error("Close handler error:", error);
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [startMinimized]);

  const restoreMainWindow = useCallback(async () => {
    try {
      await appWindow.setFullscreen(false);

      if (miniMode) {
        await appWindow.setMinSize(new LogicalSize(280, 90));
        await appWindow.setResizable(false);
        await appWindow.setSize(new LogicalSize(310, 104));
        await appWindow.setAlwaysOnTop(true);
      } else {
        await appWindow.setResizable(true);
        await appWindow.setAlwaysOnTop(false);
      }

      await appWindow.show();
      await appWindow.setFocus();
    } catch (error) {
      console.error("Window restore error:", error);
    }
  }, [miniMode]);

  const enterMiniMode = useCallback(async () => {
    try {
      await appWindow.setFullscreen(false);
      await appWindow.unmaximize();
      await appWindow.setMinSize(new LogicalSize(280, 90));
      await appWindow.setResizable(false);
      await appWindow.setSize(new LogicalSize(310, 104));
      await appWindow.setAlwaysOnTop(true);
      await appWindow.show();
      await appWindow.setFocus();
      setMiniMode(true);
    } catch (error) {
      console.error("Mini mode error:", error);
      notify(`Не удалось включить мини-режим: ${String(error)}`);
    }
  }, [notify]);

  const exitMiniMode = useCallback(async () => {
    try {
      await appWindow.setFullscreen(false);
      await appWindow.setAlwaysOnTop(false);
      await appWindow.setMinSize(new LogicalSize(480, 770));
      await appWindow.setResizable(true);
      await appWindow.setSize(new LogicalSize(560, 770));
      await appWindow.show();
      await appWindow.setFocus();
      setMiniMode(false);
    } catch (error) {
      console.error("Mini mode exit error:", error);
      notify(`Не удалось выйти из мини-режима: ${String(error)}`);
    }
  }, [notify]);

  const startCapture = useCallback(async () => {
    if (captureLock.current || selectionMode) return;

    captureLock.current = true;
    setIsCapturing(true);

    try {
      await appWindow.hide();
      await new Promise((resolve) => setTimeout(resolve, 350));

      const image = await invoke<string>("capture_screen");

      setScreenImage(`data:image/png;base64,${image}`);
      setSelection(null);
      setSelectionMode(true);

      await appWindow.setResizable(true);
      await appWindow.setFullscreen(true);
      await appWindow.show();
      await appWindow.setFocus();

      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      console.error("Capture error:", error);
      await restoreMainWindow();
      notify(`Ошибка захвата: ${String(error)}`);
    } finally {
      captureLock.current = false;
      setIsCapturing(false);
    }
  }, [selectionMode, restoreMainWindow, notify]);

  useEffect(() => {
    startCaptureRef.current = startCapture;
  }, [startCapture]);

  useEffect(() => {
    let mounted = true;

    const handler = (event: { state: string }) => {
      if (event.state === "Pressed" && mounted) {
        startCaptureRef.current();
      }
    };

    const shortcuts = [
      "PrintScreen",
      "CommandOrControl+Shift+S",
    ];

    const setup = async () => {
      for (const shortcut of shortcuts) {
        try {
          await register(shortcut, handler);
        } catch (error) {
          console.warn(`Не удалось зарегистрировать ${shortcut}:`, error);
        }
      }
    };

    void setup();

    return () => {
      mounted = false;
      void unregister(shortcuts).catch(() => {});
    };
  }, []);

  const cancelSelection = useCallback(async () => {
    setSelectionMode(false);
    setScreenImage(null);
    setSelection(null);
    dragStartRef.current = null;
    await restoreMainWindow();
  }, [restoreMainWindow]);

  const onScreenPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;

    const point = getPoint(event);
    dragStartRef.current = point;

    setSelection({
      x: point.x,
      y: point.y,
      width: 0,
      height: 0,
    });

    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onScreenPointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!dragStartRef.current) return;

    const point = getPoint(event);
    setSelection(makeRect(dragStartRef.current, point));
  };

  const onScreenPointerUp = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!dragStartRef.current) return;

    const point = getPoint(event);
    setSelection(makeRect(dragStartRef.current, point));
    dragStartRef.current = null;
  };

  const finishSelection = useCallback(async () => {
    if (!screenImage || !selection || !screenAreaRef.current) {
      notify("Сначала выдели область экрана");
      return;
    }

    if (selection.width < 3 || selection.height < 3) {
      notify("Выделенная область слишком маленькая");
      return;
    }

    try {
      const bounds = screenAreaRef.current.getBoundingClientRect();
      const cropped = await cropImage(screenImage, selection, bounds);

      setSelectionMode(false);
      setScreenImage(null);
      setSelection(null);

      await restoreMainWindow();

      setPreview(cropped);
      setCropMode(false);
      setUndoStack([]);
      setRedoStack([]);

      if (autoCopy) {
        await invoke("copy_to_clipboard", {
          imageBase64: base64FromDataUrl(cropped),
        });
      }

      if (saveHistory) {
        await invoke("add_to_history", {
          imageBase64: base64FromDataUrl(cropped),
        });

        await refreshHistory();
      }

      notify("Скриншот создан");
    } catch (error) {
      console.error("Selection error:", error);
      await cancelSelection();
      notify(`Ошибка обработки: ${String(error)}`);
    }
  }, [
    screenImage,
    selection,
    autoCopy,
    saveHistory,
    restoreMainWindow,
    refreshHistory,
    cancelSelection,
    notify,
  ]);

  useEffect(() => {
    if (!selectionMode) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void cancelSelection();
      }

      if (event.key === "Enter") {
        event.preventDefault();
        void finishSelection();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectionMode, cancelSelection, finishSelection]);

  const copyPreview = async () => {
    if (!preview) return;

    try {
      await invoke("copy_to_clipboard", {
        imageBase64: base64FromDataUrl(preview),
      });
      notify("Скопировано в буфер обмена");
    } catch (error) {
      notify(`Ошибка копирования: ${String(error)}`);
    }
  };

  const chooseSaveFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Выбери папку для скриншотов",
      });

      if (typeof selected === "string") {
        setSavePath(selected);
        notify("Папка сохранения обновлена");
      }
    } catch (error) {
      notify(`Не удалось выбрать папку: ${String(error)}`);
    }
  };

  const savePreview = async () => {
    if (!preview) return;

    try {
      const path = await invoke<string>("save_screenshot", {
        imageBase64: base64FromDataUrl(preview),
        format,
        directory: savePath,
      });

      notify(`Сохранено: ${path}`);
    } catch (error) {
      notify(`Ошибка сохранения: ${String(error)}`);
    }
  };

  const rotatePreview = async () => {
    if (!preview) return;

    try {
      const rotated = await rotateImage(preview);

      setUndoStack((stack) => [...stack, preview]);
      setRedoStack([]);
      setPreview(rotated);

      if (autoCopy) {
        await invoke("copy_to_clipboard", {
          imageBase64: base64FromDataUrl(rotated),
        });
      }
    } catch (error) {
      notify(`Ошибка поворота: ${String(error)}`);
    }
  };

  const undo = () => {
    if (!preview || undoStack.length === 0) return;

    const previous = undoStack[undoStack.length - 1];

    setRedoStack((stack) => [...stack, preview]);
    setUndoStack((stack) => stack.slice(0, -1));
    setPreview(previous);
  };

  const redo = () => {
    if (!preview || redoStack.length === 0) return;

    const next = redoStack[redoStack.length - 1];

    setUndoStack((stack) => [...stack, preview]);
    setRedoStack((stack) => stack.slice(0, -1));
    setPreview(next);
  };

  const beginCrop = () => {
    setBlurMode(false);
    setBlurSelection(null);
    setCropMode(true);
    setCropSelection(null);
    cropStartRef.current = null;
  };

  const onCropPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!cropMode || event.button !== 0) return;

    const point = getPoint(event);
    cropStartRef.current = point;

    setCropSelection({
      x: point.x,
      y: point.y,
      width: 0,
      height: 0,
    });

    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onCropPointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!cropStartRef.current) return;

    setCropSelection(
      makeRect(cropStartRef.current, getPoint(event)),
    );
  };

  const onCropPointerUp = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!cropStartRef.current) return;

    setCropSelection(
      makeRect(cropStartRef.current, getPoint(event)),
    );

    cropStartRef.current = null;
  };

  const beginBlur = () => {
    setCropMode(false);
    setCropSelection(null);
    setBlurMode(true);
    setBlurSelection(null);
    blurStartRef.current = null;
  };

  const onBlurPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!blurMode || event.button !== 0) return;

    const point = getPoint(event);
    blurStartRef.current = point;
    setBlurSelection({
      x: point.x,
      y: point.y,
      width: 0,
      height: 0,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onBlurPointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!blurStartRef.current) return;
    setBlurSelection(makeRect(blurStartRef.current, getPoint(event)));
  };

  const onBlurPointerUp = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!blurStartRef.current) return;
    setBlurSelection(makeRect(blurStartRef.current, getPoint(event)));
    blurStartRef.current = null;
  };

  const confirmBlur = async () => {
    if (!preview || !blurSelection || !previewAreaRef.current) {
      notify("Выдели область для размытия");
      return;
    }

    try {
      const bounds = previewAreaRef.current.getBoundingClientRect();
      const blurred = await blurImage(
        preview,
        blurSelection,
        bounds,
        blurStrength,
      );

      setUndoStack((stack) => [...stack, preview]);
      setRedoStack([]);
      setPreview(blurred);
      setBlurMode(false);
      setBlurSelection(null);

      if (autoCopy) {
        await invoke("copy_to_clipboard", {
          imageBase64: base64FromDataUrl(blurred),
        });
      }

      notify("Область размыта");
    } catch (error) {
      notify(`Ошибка размытия: ${String(error)}`);
    }
  };

  const confirmCrop = async () => {
    if (
      !preview ||
      !cropSelection ||
      !previewAreaRef.current
    ) {
      notify("Выдели область для обрезки");
      return;
    }

    try {
      const bounds = previewAreaRef.current.getBoundingClientRect();

      const cropped = await cropImage(
        preview,
        cropSelection,
        bounds,
      );

      setUndoStack((stack) => [...stack, preview]);
      setRedoStack([]);
      setPreview(cropped);
      setCropMode(false);
      setCropSelection(null);
      setBlurMode(false);
      setBlurSelection(null);

      if (autoCopy) {
        await invoke("copy_to_clipboard", {
          imageBase64: base64FromDataUrl(cropped),
        });
      }

      notify("Изображение обрезано");
    } catch (error) {
      notify(`Ошибка обрезки: ${String(error)}`);
    }
  };

  const openHistoryItem = async (item: HistoryItem) => {
    try {
      const image = await invoke<string>("get_history_image", {
        id: item.id,
      });

      setPreview(`data:image/png;base64,${image}`);
      setUndoStack([]);
      setRedoStack([]);
      setCropMode(false);
      setBlurMode(false);
      setBlurSelection(null);
    } catch (error) {
      notify(`Не удалось открыть снимок: ${String(error)}`);
    }
  };

  const removeHistoryItem = async (
    event: React.MouseEvent,
    item: HistoryItem,
  ) => {
    event.stopPropagation();

    try {
      await invoke("delete_history_item", { id: item.id });
      await refreshHistory();
      notify("Снимок удалён из истории");
    } catch (error) {
      notify(`Ошибка удаления: ${String(error)}`);
    }
  };

  const resetSettings = () => {
    setSavePath("Niyin Shots");
    setFormat("PNG");
    setAutoCopy(true);
    setShowToolbar(true);
    setSaveHistory(true);
    setStartMinimized(false);
    notify("Настройки сброшены");
  };

  if (selectionMode && screenImage) {
    return (
      <div
        className="selection-screen"
        ref={screenAreaRef}
        onPointerDown={onScreenPointerDown}
        onPointerMove={onScreenPointerMove}
        onPointerUp={onScreenPointerUp}
        onContextMenu={(event) => event.preventDefault()}
      >
        <img
          className="selection-background"
          src={screenImage}
          alt=""
          draggable={false}
        />

        <div className="selection-shade" />

        {selection && (
          <div
            className="selection-rectangle"
            style={{
              left: selection.x,
              top: selection.y,
              width: selection.width,
              height: selection.height,
            }}
          >
            <span className="selection-size">
              {Math.round(selection.width)} × {Math.round(selection.height)}
            </span>
          </div>
        )}

        <div
          className="selection-toolbar"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="selection-toolbar-info">
            <Scissors size={16} />
            <div>
              <strong>Выделение области</strong>
              <span>
                {selection
                  ? `${Math.round(selection.width)} × ${Math.round(selection.height)} px`
                  : "Зажми левую кнопку мыши и выдели область"}
              </span>
            </div>
          </div>

          <div className="selection-toolbar-actions">
            <button
              className="selection-cancel"
              onClick={() => void cancelSelection()}
              type="button"
            >
              Отмена
              <kbd>Esc</kbd>
            </button>

            <button
              className="selection-confirm"
              onClick={() => void finishSelection()}
              disabled={!selection || selection.width < 3 || selection.height < 3}
              type="button"
            >
              <Check size={15} />
              Сделать снимок
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>

        <div className="selection-hint">
          Выдели нужную область экрана
        </div>
      </div>
    );
  }

  if (miniMode) {
    return (
      <div
        className="mini-shell"
        data-tauri-drag-region
        onPointerDown={(event) => {
          if (event.button !== 0 || (event.target instanceof Element && event.target.closest("button"))) return;
          void appWindow.startDragging().catch((error) => console.error("Window drag error:", error));
        }}
        style={{
          width: "100%",
          height: "100%",
          boxSizing: "border-box",
          padding: "12px 14px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 10,
          overflow: "hidden",
          color: "#F4F4F5",
          background: "#171719",
          border: "1px solid #343438",
          borderRadius: 0,
          fontFamily: "Inter, Segoe UI, sans-serif",
          userSelect: "none",
        }}
      >
        <div
          data-tauri-drag-region
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            minHeight: 25,
          }}
        >
          <div data-tauri-drag-region style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <div
              data-tauri-drag-region
              style={{
                width: 27,
                height: 27,
                borderRadius: 8,
                display: "grid",
                placeItems: "center",
                color: "white",
                background: "#8B7CFF",
              }}
            >
              <Camera size={15} strokeWidth={2.2} />
            </div>
            <span data-tauri-drag-region style={{ fontSize: 15, fontWeight: 750, letterSpacing: "-0.4px" }}>
              Niyin<span style={{ color: "#8B7CFF" }}> Shots</span>
            </span>
            <span
              data-tauri-drag-region
              style={{ fontSize: 9, letterSpacing: 1, color: "#929299", fontWeight: 700 }}
            >
              MINI
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <button
              type="button"
              title="Свернуть"
              onClick={() => void (startMinimized ? appWindow.hide() : appWindow.minimize())}
              style={miniWindowButtonStyle}
            >
              <Minimize2 size={14} />
            </button>
            <button
              type="button"
              title="Закрыть"
              onClick={() => void appWindow.close()}
              style={{ ...miniWindowButtonStyle, color: "#E58A8A" }}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}>
          <button
            type="button"
            disabled={isCapturing}
            onClick={() => void startCapture()}
            style={{
              flex: 1,
              height: 36,
              border: 0,
              borderRadius: 8,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              color: "#FFFFFF",
              background: isCapturing ? "#6559B8" : "#8B7CFF",
              fontSize: 12,
              fontWeight: 650,
              cursor: isCapturing ? "wait" : "pointer",
              opacity: isCapturing ? 0.7 : 1,
            }}
          >
            <Camera size={15} />
            {isCapturing ? "Создаю снимок…" : "Сделать скриншот"}
          </button>
          <button
            type="button"
            title="Обычный режим"
            onClick={() => void exitMiniMode()}
            style={{
              width: 38,
              height: 36,
              flex: "0 0 38px",
              border: "1px solid #3B3B40",
              borderRadius: 8,
              display: "grid",
              placeItems: "center",
              color: "#E4E4E7",
              background: "#262629",
              cursor: "pointer",
            }}
          >
            <Maximize2 size={15} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <div className="brand-icon">
            <Camera size={17} strokeWidth={2.2} />
          </div>

          <span className="brand-name">
            Niyin<span> Shots</span>
          </span>

          <span className="brand-divider" />

          <span className="brand-caption">
            {page === "home"
              ? ""
              : page === "settings"
                ? "НАСТРОЙКИ"
                : "О ПРИЛОЖЕНИИ"}
          </span>
        </div>

        <div className="header-actions">
          {page !== "home" && (
            <button
              className="icon-button"
              title="Назад"
              onClick={() => setPage("home")}
              type="button"
            >
              <ArrowLeft size={16} />
            </button>
          )}

          <button
            className={`icon-button ${page === "settings" ? "selected" : ""}`}
            title="Настройки"
            onClick={() => setPage(page === "settings" ? "home" : "settings")}
            type="button"
          >
            <Settings2 size={17} />
          </button>

          <button
            className={`icon-button ${page === "about" ? "selected" : ""}`}
            title="О приложении"
            onClick={() => setPage(page === "about" ? "home" : "about")}
            type="button"
          >
            <Info size={16} />
          </button>

          <button
            className="icon-button"
            title="Мини-режим"
            onClick={() => void enterMiniMode()}
            type="button"
          >
            <Minimize2 size={16} />
          </button>

          <span className="window-controls-divider" />

          <button
            className="window-control"
            title="Свернуть"
            onClick={() => void (startMinimized ? appWindow.hide() : appWindow.minimize())}
            type="button"
          >
            <span>−</span>
          </button>

          <button
            className="window-control"
            title="Развернуть"
            onClick={() => void appWindow.toggleMaximize()}
            type="button"
          >
            <span>□</span>
          </button>

          <button
            className="window-control close-control"
            title="Закрыть"
            onClick={() => void (startMinimized ? appWindow.hide() : appWindow.close())}
            type="button"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <main className="main-content">
        <div key={page} className="page-transition">
        {page === "home" && (
          <>
            <section className="shots-hero">
              <div className="shots-hero-orb" />
              <div className="shots-hero-topline">
                <span className="shots-eyebrow"><span className="status-dot" /> SNAPSHOT STUDIO</span>
                <span className="shots-platform"><Monitor size={12} /> WINDOWS</span>
              </div>
              <div className="shots-hero-content">
                <div className="shots-hero-icon"><Camera size={24} strokeWidth={1.8} /></div>
                <h1>Поймай нужный момент<span>.</span></h1>
                <p>Сделай снимок экрана, отредактируй его и сохрани за пару секунд.</p>
                <button className="capture-button shots-capture-button" disabled={isCapturing} onClick={() => void startCapture()} type="button">
                  <Camera size={16} />
                  {isCapturing ? "Создаю снимок…" : "Сделать скриншот"}
                  <ChevronRight size={15} />
                </button>
                <div className="shots-shortcut"><span>Быстрый запуск</span><kbd>PrtSc</kbd><span>или</span><kbd>Ctrl</kbd><span>+</span><kbd>Shift</kbd><span>+</span><kbd>S</kbd></div>
              </div>
              <div className="shots-hero-corner shots-hero-corner-one" />
              <div className="shots-hero-corner shots-hero-corner-two" />
            </section>
            <section className="history-section">
              <div className="section-title">
                <div className="section-title-left">
                  <History size={15} />
                  <h2>Последние снимки</h2>
                  <span className="history-count">
                    {historyItems.length}
                  </span>
                </div>

                <button
                  className="subtle-button"
                  onClick={refreshHistory}
                  type="button"
                >
                  Обновить
                  <RotateCw size={12} />
                </button>
              </div>

              {historyItems.length === 0 ? (
                <div className="history-empty">
                  <div className="history-empty-icon">
                    <Image size={20} strokeWidth={1.6} />
                  </div>
                  <div>
                    <strong>Пока нет скриншотов</strong>
                    <span>Твои снимки будут появляться здесь</span>
                  </div>
                </div>
              ) : (
                <div className="history-scroll">
                  <div className="history-grid">
                    {historyItems.map((item) => (
                      <div
                        className="history-card"
                        key={item.id}
                        onClick={() => void openHistoryItem(item)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            void openHistoryItem(item);
                          }
                        }}
                      >
                        <div className="history-thumb">
                          <img
                            src={`data:image/png;base64,${item.thumbnail}`}
                            alt={item.name}
                          />
                          <button
                            className="history-delete"
                            title="Удалить"
                            onClick={(event) =>
                              void removeHistoryItem(event, item)
                            }
                            type="button"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>

                        <div className="history-card-info">
                          <strong>{item.name}</strong>
                          <span>
                            {item.width} × {item.height} · {formatDate(item.createdAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </>
        )}

        {page === "settings" && (
          <div className="settings-view">
            <div className="view-heading">
              <div>
                <h1>Настройки</h1>
                <p>Настрой Niyin Shots под себя</p>
              </div>

              <button
                className="reset-icon-button"
                onClick={resetSettings}
                title="Сбросить настройки"
                type="button"
              >
                <RotateCcw size={15} />
              </button>
            </div>

            <section className="settings-group">
              <div className="group-heading">
                <HardDrive size={14} />
                <span>СОХРАНЕНИЕ</span>
              </div>

              <SettingRow
                icon={FolderOpen}
                title="Папка сохранения"
                description="Выбери папку на компьютере"
              >
                <div className="path-control">
                  <input
                    value={savePath}
                    onChange={(event) => setSavePath(event.target.value)}
                    placeholder="Niyin Shots"
                  />
                  <button
                    title="Выбрать папку через Проводник"
                    onClick={() => void chooseSaveFolder()}
                    type="button"
                  >
                    <FolderOpen size={14} />
                  </button>
                </div>
              </SettingRow>

              <SettingRow
                icon={Image}
                title="Формат изображения"
                description="Формат сохраняемых файлов"
              >
                <select
                  className="setting-select"
                  value={format}
                  onChange={(event) => setFormat(event.target.value)}
                >
                  <option>PNG</option>
                  <option>JPG</option>
                  <option>WEBP</option>
                </select>
              </SettingRow>
            </section>

            <section className="settings-group">
              <div className="group-heading">
                <Zap size={14} />
                <span>ПОВЕДЕНИЕ</span>
              </div>

              <SettingRow
                icon={Copy}
                title="Автокопирование"
                description="Копировать снимок после захвата"
              >
                <Toggle checked={autoCopy} onChange={setAutoCopy} />
              </SettingRow>

              <SettingRow
                icon={Camera}
                title="Панель действий"
                description="Показывать панель после захвата"
              >
                <Toggle checked={showToolbar} onChange={setShowToolbar} />
              </SettingRow>

              <SettingRow
                icon={Clock3}
                title="История снимков"
                description="Хранить последние 50 снимков"
              >
                <Toggle checked={saveHistory} onChange={setSaveHistory} />
              </SettingRow>

              <SettingRow
                icon={Moon}
                title="Сворачивать в трей"
                description="Сворачивать окно в системный трей кнопкой «Закрыть» или «Свернуть»"
              >
                <Toggle
                  checked={startMinimized}
                  onChange={setStartMinimized}
                />
              </SettingRow>
            </section>

            <section className="settings-group hotkeys-group">
              <div className="group-heading">
                <Keyboard size={14} />
                <span>ГОРЯЧИЕ КЛАВИШИ</span>
              </div>

              <div className="hotkey-row">
                <div>
                  <strong>Область экрана</strong>
                  <span>Начать выделение</span>
                </div>
                <kbd>PrtSc</kbd>
              </div>

              <div className="hotkey-row">
                <div>
                  <strong>Альтернативный запуск</strong>
                  <span>Начать выделение</span>
                </div>
                <kbd>Ctrl + Shift + S</kbd>
              </div>

              <div className="hotkey-row">
                <div>
                  <strong>Отмена</strong>
                  <span>Закрыть режим выделения</span>
                </div>
                <kbd>Esc</kbd>
              </div>
            </section>

            <div className="settings-bottom">
              <span>Настройки сохраняются автоматически</span>
              <button onClick={resetSettings} type="button">
                <Trash2 size={13} />
                Сбросить
              </button>
            </div>
          </div>
        )}

        {page === "about" && (
          <div className="about-view">
            <div className="about-mark">
              <Camera size={28} />
            </div>

            <h1>Niyin<span> Shots</span></h1>

            <div className="about-version">0.1.0</div>

            <p className="about-description">
              Компактный инструмент для создания и управления скриншотами.
              Быстро, удобно и без лишних действий.
            </p>

            <button
              className="about-back"
              onClick={() => setPage("home")}
              type="button"
            >
              Вернуться к скриншотам
              <ChevronRight size={14} />
            </button>
          </div>
        )}
        </div>
      </main>

      {preview && (
        <div className="preview-overlay">
          <div className="preview-window">
            <div className="preview-header">
              <div>
                <Image size={15} />
                <span>Редактор скриншота</span>
              </div>

              <button
                className="icon-button"
                onClick={() => {
                  setPreview(null);
                  setCropMode(false);
                  setCropSelection(null);
                  setBlurMode(false);
                  setBlurSelection(null);
                }}
                title="Закрыть"
                type="button"
              >
                <X size={16} />
              </button>
            </div>

            <div className="editor-toolbar">
              <button
                className="editor-tool"
                onClick={undo}
                disabled={undoStack.length === 0}
                title="Отменить"
                type="button"
              >
                <Undo2 size={15} />
              </button>

              <button
                className="editor-tool"
                onClick={redo}
                disabled={redoStack.length === 0}
                title="Повторить"
                type="button"
              >
                <Redo2 size={15} />
              </button>

              <span className="editor-divider" />

              <button
                className={`editor-tool ${cropMode ? "active" : ""}`}
                onClick={cropMode ? () => setCropMode(false) : beginCrop}
                title="Обрезать"
                type="button"
              >
                <Crop size={15} />
                <span>Обрезать</span>
              </button>

              <button
                className={`editor-tool ${blurMode ? "active" : ""}`}
                onClick={blurMode ? () => {
                  setBlurMode(false);
                  setBlurSelection(null);
                } : beginBlur}
                title="Размыть область"
                type="button"
              >
                <Scissors size={15} />
                <span>Размытие</span>
              </button>

              {blurMode && (
                <label className="blur-strength-control">
                  <span>Сила</span>
                  <input
                    type="range"
                    min="2"
                    max="20"
                    value={blurStrength}
                    onChange={(event) => setBlurStrength(Number(event.target.value))}
                  />
                  <strong>{blurStrength}</strong>
                </label>
              )}

              <button
                className="editor-tool"
                onClick={() => void rotatePreview()}
                title="Повернуть на 90°"
                type="button"
              >
                <RotateCw size={15} />
                <span>Повернуть</span>
              </button>

              {cropMode && (
                <button
                  className="editor-tool editor-apply"
                  onClick={() => void confirmCrop()}
                  type="button"
                >
                  <Check size={14} />
                  Применить обрезку
                </button>
              )}

              {blurMode && (
                <button
                  className="editor-tool editor-apply"
                  onClick={() => void confirmBlur()}
                  type="button"
                  disabled={!blurSelection || blurSelection.width < 3 || blurSelection.height < 3}
                >
                  <Check size={14} />
                  Применить размытие
                </button>
              )}
            </div>

            <div className="preview-image-container">
              <div
                className={`preview-image-wrap ${cropMode || blurMode ? "crop-active" : ""}`}
                ref={previewAreaRef}
                onPointerDown={blurMode ? onBlurPointerDown : onCropPointerDown}
                onPointerMove={blurMode ? onBlurPointerMove : onCropPointerMove}
                onPointerUp={blurMode ? onBlurPointerUp : onCropPointerUp}
              >
                <img src={preview} alt="Предпросмотр скриншота" />

                {cropMode && cropSelection && (
                  <div
                    className="crop-selection"
                    style={{
                      left: cropSelection.x,
                      top: cropSelection.y,
                      width: cropSelection.width,
                      height: cropSelection.height,
                    }}
                  />
                )}

                {blurMode && blurSelection && (
                  <div
                    className="blur-selection"
                    style={{
                      left: blurSelection.x,
                      top: blurSelection.y,
                      width: blurSelection.width,
                      height: blurSelection.height,
                    }}
                  />
                )}
              </div>
            </div>

            <div className="preview-footer">
              <span>
                {cropMode
                  ? "Выдели область для обрезки"
                  : blurMode
                    ? "Выдели область, которую нужно размыть"
                    : `${format} · готов к сохранению`}
              </span>

              <div className="preview-actions">
                <button
                  className="editor-secondary"
                  onClick={() => void copyPreview()}
                  type="button"
                >
                  <Copy size={14} />
                  Копировать
                </button>

                <button
                  className="capture-button"
                  onClick={() => void savePreview()}
                  type="button"
                >
                  <Save size={14} />
                  Сохранить
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {notification && (
        <div className="toast">
          <Info size={15} />
          {notification}
          <button
            onClick={() => setNotification("")}
            aria-label="Закрыть уведомление"
            type="button"
          >
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
