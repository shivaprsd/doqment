import { addLink, getViewerEventBus, isTouchScreen, setHashParam } from "./utils.js";

const Doqment = {
  config: {},
  options: { autoToolbar: false },
  scrollDir: -1,
  scrollMark: 0,
  oldScrollTop: 0,
  zoomScale: 0,
  zoomTfm: {},

  getReaderConfig() {
    return {
      docStyle: document.documentElement.style,
      viewer: document.getElementById("viewerContainer"),
      printButton: document.getElementById("printButton"),
      secondaryOpen: document.getElementById("secondaryOpenFile"),
      viewerClassList: document.getElementById("outerContainer").classList
    };
  },

  init() {
    let path = (new URL(import.meta.url)).pathname;
    path = path.substring(0, path.lastIndexOf("/") + 1);
    addLink("stylesheet", path + "doqment.css");
    this.load();
  },

  load() {
    this.config = this.getReaderConfig();
    /* Auto-hide toolbar by default on touch devices */
    if (isTouchScreen()) {
      this.options.autoToolbar = true;
    }
    const { viewer, printButton, secondaryOpen } = this.config;
    viewer.addEventListener("scroll", this.toggleToolbar.bind(this));
    viewer.addEventListener("dblclick", this.toggleSmartZoom.bind(this));
    document.addEventListener("keydown", this.handleShortcut.bind(this));
    this.recreateOpenFile(printButton, "print").addEventListener("click", e => {
      secondaryOpen.dispatchEvent(new Event("click"));
    });
    const app = window.PDFViewerApplication;
    getViewerEventBus(app).then(eventBus => {
      /* Set base URL of PDF's links (bookmarks) to the original URL */
      eventBus.on("documentinit", () => {
        app.pdfLinkService.baseUrl = app.baseUrl;
      });
      eventBus.on("pagerendered", ({ source, isDetailView }) => {
        if (isDetailView)
          return;
        /* The tab URL stays the same after opening a local PDF. */
        if (app.baseUrl === "/pages/Open%20File")
          this.addDropZone(source, 940);
        else if (app.baseUrl === "/pages/Try%20Again")
          this.addDropZone(source, 845);
      });
      const options = JSON.parse(localStorage.getItem("doqment.options"));
      if (options?.showPdfTitle === false) {
        eventBus.on("metadataloaded", () => app.setTitleUsingUrl(app.url));
      }
      if (options?.trackOutline !== false) {
        const update = () => eventBus.dispatch("currentoutlineitem");
        eventBus.on("pagesloaded", () => eventBus.on("pagechanging", update));
      }
      eventBus.on("documenterror", this.handleError.bind(this));
      eventBus.on("resize", this.resetZoomStatus.bind(this));
      eventBus.on("scalechanging", this.resetZoomStatus.bind(this));
    });
  },

  recreateOpenFile(toolbarButton, name) {
    const openButton = toolbarButton.cloneNode(true);
    openButton.id = "openFile";
    toolbarButton.before(openButton);
    openButton.outerHTML = openButton.outerHTML.replaceAll(name, "open-file");
    return toolbarButton.previousElementSibling;
  },

  addDropZone({ div, viewport }, top) {
    let button = div.querySelector(".openDropZone");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "openDropZone";
      button.setAttribute("data-l10n-id", "pdfjs-open-file-button");
      button.setAttribute("aria-labelledby", "secondaryOpenFile");
      const input = document.getElementById("fileInput");
      if (input)
        input.accept = "application/pdf,.pdf";
      button.addEventListener("click", () => this.config.secondaryOpen.click());
      div.append(button);
    }
    /* Dashed box in PDF points, transformed for the current rotation and zoom. */
    const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(
      [160, 140, 1760, top]
    );
    button.style.left = Math.min(x1, x2) / viewport.width * 100 + "%";
    button.style.top = Math.min(y1, y2) / viewport.height * 100 + "%";
    button.style.width = Math.abs(x2 - x1) / viewport.width * 100 + "%";
    button.style.height = Math.abs(y2 - y1) / viewport.height * 100 + "%";
  },

  toggleToolbar() {
    const smallDevice = window.matchMedia("(max-height: 384px)");
    if (!this.options.autoToolbar || !smallDevice.matches) {
      return;
    }
    const hideThresh = 50, showThresh = -20;
    const {viewer} = this.config;
    let delta = viewer.scrollTop - this.oldScrollTop;
    this.oldScrollTop = viewer.scrollTop;
    if (!this.scrollMark && this.scrollDir * delta < 0) {
      this.scrollDir = -this.scrollDir;
      this.scrollMark = viewer.scrollTop;
    }
    if (this.scrollMark) {
      const { viewerClassList } = this.config;
      delta = viewer.scrollTop - this.scrollMark;
      if (delta > hideThresh) {
        viewerClassList.add("toolbarHidden", "auto");
        this.scrollMark = 0;
      } else if (delta < showThresh) {
        viewerClassList.remove("toolbarHidden", "auto");
        this.scrollMark = 0;
      }
    }
  },

  handleShortcut(e) {
    const tag = e.target.tagName;
    const modifier = e.ctrlKey || e.metaKey || e.altKey;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
        e.target.isContentEditable || modifier)
      return;
    if (e.code === "F3" && !e.shiftKey) {
      const { viewerClassList } = this.config;
      viewerClassList.toggle("toolbarHidden");
      viewerClassList.remove("auto");
      e.preventDefault();
    } else if (e.key === "z" || e.key === "Z") {
      this.toggleSmartZoom(e);
    }
  },

  async handleError(details) {
    const app = window.PDFViewerApplication;
    let pdfUrl;
    try { pdfUrl = new URL(app.baseUrl); } catch (_) { }

    const isFirefox = window.location.protocol === "moz-extension:";
    const chromeStat = () => chrome.runtime.sendMessage({action: "checkDefault"});
    const { message } = details;
    const info = "You can directly download the PDF from the toolbar.";

    if (pdfUrl && !isFirefox && (await chromeStat())?.isDefault) {
      const query = "Do you want to load the link in the built-in PDF viewer?";
      const loadDirect = window.confirm(`${message}\n${info}\n\n${query}`);
      if (loadDirect) {
        pdfUrl.hash = window.location.hash;
        setHashParam(pdfUrl, "doqment", "ignore");
        window.location.replace(pdfUrl.toString());
      }
    } else {
      window.alert(`${message}\n\n${info}`);
    }
    app.loadingBar?.hide();

    const isMediumView = window.matchMedia("(max-width: 750px)").matches;
    const button = document.getElementById(
      isMediumView ? "secondaryToolbarToggleButton" : "downloadButton"
    );
    const removeOutline = evt => evt.target.classList.remove("outline");
    button?.classList.add("outline");
    button?.addEventListener("click", removeOutline, { once: true });
  },

  /* Smart zoom */
  toggleSmartZoom(e) {
    const pdfViewer = window.PDFViewerApplication.pdfViewer;
    if (!pdfViewer.pagesCount || pdfViewer.isInPresentationMode ||
        pdfViewer.annotationEditorMode > 0)
      return;
    if (e.detail > 0 && !("ontouchstart" in window))    /* not a double tap */
      return;
    e.preventDefault();
    const viewBox = pdfViewer.container;
    const {target, coord} = this.getZoomTarget(e, viewBox);
    const pageNum = target.closest(".page")?.dataset.pageNumber ||
                    pdfViewer.currentPageNumber;
    const page = pdfViewer.getPageView(pageNum - 1);
    const curZoom = page.div.offsetWidth / viewBox.clientWidth;
    /* Smart zoom only if page is in view range, but zoomed out */
    if (curZoom > 0.8 && curZoom < 2 && !this.zoomScale) {
      this.zoomTfm = this.smartZoom(target, coord, page);
      const scroll = Math.round(-this.zoomTfm.scrollX);
      this.config.docStyle.setProperty("--scroll-snap", scroll + "px");
      this.config.viewerClassList.add("smartZoom")
    } else {
      const zoomInv = 1 / this.zoomTfm.scale || 1;
      pdfViewer.currentScaleValue = "page-width";
      viewBox.scrollBy(0, (zoomInv - 1) * coord);
    }
  },
  getZoomTarget(e, viewBox) {
    let tgt, ypos;
    if (e.detail) {         /* Double click */
      tgt = e.target;
      ypos = e.clientY;
    } else {                /* Keyboard shortcut */
      tgt = [...document.querySelectorAll(".page :hover")].pop() || viewBox;
      const tgtRect = tgt.getBoundingClientRect();
      ypos = (tgtRect.top + tgtRect.bottom) / 2;
    }
    return {target: tgt, coord: ypos - viewBox.offsetTop};
  },

  smartZoom(target, coord, page, nbrLines = 1, zoomPad = 0.015, maxZoom = 5) {
    const pdfViewer = window.PDFViewerApplication.pdfViewer;
    const viewBox = pdfViewer.container;
    const tgtRect = target.getBoundingClientRect();
    const nbrRects = r => {
      const {top, bottom, height} = tgtRect;
      const range = (nbrLines + 0.5) * height;
      return (r.top > top - range) && (r.bottom < bottom + range);
    }
    /* Get non-empty text rects around target in the page */
    const textLayerDiv = page.textLayer.div;
    const texts = [...textLayerDiv.querySelectorAll("span")];
    let textRects = texts.map(e => e.getBoundingClientRect());
    if (texts.includes(target))
      textRects = this.colRects(target, textRects.filter(nbrRects));
    const pageLeft = textLayerDiv.getBoundingClientRect().left;
    /* Find zoom & scroll to fit text span to viewer width */
    const minLeft = Math.min(...textRects.map(r => r.left));
    const maxRight = Math.max(...textRects.map(r => r.right));
    const textSpan = maxRight - minLeft;
    let zoom = 1, offset = viewBox.scrollLeft, scroll = 0;
    if (textSpan > 0) {
      zoom = viewBox.clientWidth / textSpan * (1 - 2 * zoomPad);
      zoom = Math.min(zoom, maxZoom);
      offset = page.div.clientLeft + (minLeft - pageLeft) * zoom;
      offset -= viewBox.clientWidth * zoomPad;
      scroll = (zoom - 1) * coord;
      /* Apply if a valid zoom */
      if (zoom && zoom > 0) {
        this.zoomScale = zoom * page.scale;
        pdfViewer.currentScale = this.zoomScale;
        viewBox.scrollTo(offset, viewBox.scrollTop + scroll);
      }
    }
    return {scale: zoom, scrollX: offset, scrollY: scroll};
  },

  colRects(target, rects, gutterSize = 2.5) {
    const tgtRect = target.getBoundingClientRect();
    const charWidth = tgtRect.width / target.innerText.length;
    const range = gutterSize * charWidth;
    let {left, right} = tgtRect;
    let nbrs = [tgtRect];
    let addRects;
    do {
      addRects = 0;
      rects.forEach(r => {
        if (nbrs.includes(r))
          return;
        if (r.left < left && r.right > left - range) {
          nbrs.push(r);
          left = Math.min(left, r.left);
          ++addRects;
        } else if (r.right > right && r.left < right + range) {
          nbrs.push(r);
          right = Math.max(right, r.right);
          ++addRects;
        }
      });
    } while (addRects);
    return nbrs;
  },

  resetZoomStatus(e) {
    if (e.scale !== this.zoomScale) {
      this.zoomScale = 0;
      this.zoomTfm = {};
      this.config.viewerClassList.remove("smartZoom")
      this.config.docStyle.removeProperty("--scroll-snap");
    }
  }
}

/* Initialisation */
if (document.readyState === "interactive" || document.readyState === "complete") {
  Doqment.init();
} else {
  document.addEventListener("DOMContentLoaded", Doqment.init, true);
}
