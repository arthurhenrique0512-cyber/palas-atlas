/**
 * ============================================================================
 * CONTROLADOR AO VIVO DA HOME (PALAS ATLAS)
 * ============================================================================
 * Unifica e alimenta exclusivamente por lâminas com status === "ativa":
 *   1. Prancha Óptica do Hero (#heroOpticalStage) — sem marcações, rotação por hora.
 *   2. Vitrine do Console (#heroSlideShowcase) — crossfade + zoom contínuo.
 *   3. Lâminas Populares (#secaoLaminasPopulares) — teto de 4 cartões com rotação automática.
 *   4. Contadores dinâmicos de Histologia, módulos e links padrão do microscópio.
 */
import { escaparHTML } from "./sanitizer.js";
import {
  subscribeActiveSlides,
  getHourlySlideIndex,
  getMsUntilNextHour
} from "./active-slides-store.js?v=20261207v2";

const MAX_POPULAR_VISIBLE = 5;
const VITRINE_INTERVAL_MS = 8000;

export function initHomeShowcase() {
  if (!document.getElementById("pgHome")) return;

  let activeSlides = [];
  let isOverrideActive = false;
  let lastAppliedSignature = null;
  const warmedUrls = new Set();

  // Estado do Hero (rotação horária)
  let hourlyTimer = null;

  // Estado da Vitrine
  let vitrineIndex = 0;
  let vitrineTimer = null;
  let vitrineHovered = false;
  let vitrineTransitioning = false;
  let vitrineRevealTimer = null;

  const prefersReducedMotion = () =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function getSlidesSignature(list) {
    if (!Array.isArray(list)) return "";
    return list
      .map((s) =>
        [
          s?.id || "",
          s?.nome || "",
          s?.thumbnailUrl || "",
          s?.stainBadge || "",
          s?.topico || "",
          s?.topicoLabel || "",
          s?.topicoShort || "",
          s?.subtitulo || "",
          Number(s?.raw?.acessos ?? s?.acessos) || 0
        ].join("|")
      )
      .join("\n");
  }

  function warmImageUrl(url) {
    if (!url || typeof url !== "string" || warmedUrls.has(url) || typeof Image === "undefined") return;
    warmedUrls.add(url);
    const pre = new Image();
    pre.decoding = "async";
    pre.src = url;
  }

  function warmSlideCollection(slides) {
    if (!Array.isArray(slides) || slides.length === 0) return;
    const scheduleIdle =
      typeof window !== "undefined" && typeof window.requestIdleCallback === "function"
        ? (fn) => window.requestIdleCallback(fn, { timeout: 1200 })
        : (fn) => setTimeout(fn, 300);

    scheduleIdle(() => {
      slides.forEach((s) => {
        if (s?.thumbnailUrl) warmImageUrl(s.thumbnailUrl);
      });
    });
  }

  // -------------------------------------------------------------------------
  // 1. PRANCHA ÓPTICA DO HERO (HORÁRIA + SEM MARCAÇÕES + LUPA 2.4x)
  // -------------------------------------------------------------------------
  function renderHeroPlate(nowMs = Date.now()) {
    const imgEl = document.getElementById("heroSpecimenImg");
    const titleEl = document.getElementById("heroSpecimenTitle");
    const metaEl = document.getElementById("heroSpecimenMeta");
    const linkEl = document.getElementById("heroSpecimenLink");
    const winEl = document.getElementById("heroOpticalWindow");
    const loupeEl = document.getElementById("heroOpticalLoupe");

    if (!activeSlides.length) {
      if (titleEl) titleEl.textContent = "Acervo em carregamento";
      if (metaEl) metaEl.textContent = "Aguardando lâminas ativas";
      if (imgEl) {
        imgEl.removeAttribute("src");
        imgEl.classList.add("opacity-0");
      }
      if (loupeEl) loupeEl.style.backgroundImage = "";
      return;
    }

    const idx = getHourlySlideIndex(activeSlides.length, nowMs);
    const slide = activeSlides[idx];
    if (!slide) return;

    if (imgEl) {
      const targetSrc = slide.thumbnailUrl || "";
      if (imgEl.getAttribute("src") !== targetSrc) {
        imgEl.src = targetSrc;
      }
      imgEl.alt = `${slide.nome} — Lâmina histológica real`;
      imgEl.classList.remove("hidden");
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        imgEl.classList.remove("opacity-0");
        imgEl.classList.add("opacity-100");
        if (winEl) winEl.classList.add("is-img-loaded");
      } else {
        imgEl.classList.remove("opacity-100");
        imgEl.classList.add("opacity-0");
        if (winEl) winEl.classList.remove("is-img-loaded");
        const onReveal = () => {
          if (imgEl.getAttribute("src") !== targetSrc) return;
          imgEl.classList.remove("opacity-0");
          imgEl.classList.add("opacity-100");
          if (winEl) winEl.classList.add("is-img-loaded");
        };
        imgEl.addEventListener("load", onReveal, { once: true });
        imgEl.addEventListener("error", onReveal, { once: true });
      }
    }
    if (titleEl) titleEl.textContent = slide.nome;
    if (metaEl) metaEl.textContent = `${slide.topicoShort} · ${slide.stainBadge}`;
    if (linkEl) {
      linkEl.setAttribute("href", slide.link);
      linkEl.setAttribute("aria-label", `Abrir ${slide.nome} no microscópio`);
    }
    if (winEl) winEl.setAttribute("data-href", slide.link);
    if (loupeEl) loupeEl.style.backgroundImage = `url('${slide.thumbnailUrl}')`;
  }

  function scheduleNextHourRotation() {
    clearTimeout(hourlyTimer);
    hourlyTimer = setTimeout(() => {
      renderHeroPlate(Date.now());
      scheduleNextHourRotation();
    }, getMsUntilNextHour(Date.now()));
  }

  function setupHeroOpticalStage() {
    const win = document.getElementById("heroOpticalWindow");
    const img = document.getElementById("heroSpecimenImg");
    const loupe = document.getElementById("heroOpticalLoupe");

    if (win) {
      win.addEventListener("click", (e) => {
        if (e.target.closest("a, button")) return;
        const href = win.getAttribute("data-href");
        if (href) window.location.href = href;
      });
    }

    if (win && img && loupe && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      const ZOOM = 2.4;
      const LOUPE_RADIUS = 68;
      win.addEventListener("mousemove", (e) => {
        if (window.innerWidth < 1024 || !img.getAttribute("src")) {
          loupe.classList.remove("is-visible");
          return;
        }
        const rect = win.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const natW = img.naturalWidth || rect.width;
        const natH = img.naturalHeight || rect.height;
        const coverScale = Math.max(rect.width / natW, rect.height / natH);
        const renderedW = natW * coverScale;
        const renderedH = natH * coverScale;
        const offsetX = (rect.width - renderedW) / 2;
        const offsetY = (rect.height - renderedH) / 2;
        const bgW = renderedW * ZOOM;
        const bgH = renderedH * ZOOM;
        const bgX = LOUPE_RADIUS - (cx - offsetX) * ZOOM;
        const bgY = LOUPE_RADIUS - (cy - offsetY) * ZOOM;

        loupe.style.transform = `translate3d(${cx - LOUPE_RADIUS}px, ${cy - LOUPE_RADIUS}px, 0)`;
        loupe.style.backgroundSize = `${bgW}px ${bgH}px`;
        loupe.style.backgroundPosition = `${bgX}px ${bgY}px`;
        loupe.classList.add("is-visible");
      });
      win.addEventListener("mouseleave", () => {
        loupe.classList.remove("is-visible");
      });
    }

    const progressBar = document.getElementById("palasScrollProgress");
    if (progressBar) {
      let ticking = false;
      const updateScrollProgress = () => {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        const ratio = Math.min(1, Math.max(0, window.scrollY / max));
        progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
        ticking = false;
      };
      window.addEventListener(
        "scroll",
        () => {
          if (!ticking) {
            ticking = true;
            requestAnimationFrame(updateScrollProgress);
          }
        },
        { passive: true }
      );
      updateScrollProgress();
    }
  }

  // -------------------------------------------------------------------------
  // 2. VITRINE DO CONSOLE DE BUSCA (#heroSlideShowcase)
  // -------------------------------------------------------------------------
  function triggerVitrineZoom(imgEl) {
    if (!imgEl) return;
    imgEl.style.transition = "none";
    imgEl.style.transform = "scale(1)";
    imgEl.style.opacity = "0";
    void imgEl.offsetWidth;
    imgEl.style.transition = "opacity 0.6s ease-out, transform 6s cubic-bezier(0.25, 1, 0.5, 1)";
    imgEl.style.opacity = "1";
    imgEl.style.transform = "scale(1.05)";
  }

  function revealVitrineImage(imgEl, cardEl, expectedUrl) {
    if (!imgEl) return;
    clearTimeout(vitrineRevealTimer);

    const finishReveal = () => {
      clearTimeout(vitrineRevealTimer);
      if (imgEl.getAttribute("src") !== expectedUrl) return;
      if (cardEl) cardEl.classList.add("is-img-loaded");
      triggerVitrineZoom(imgEl);
    };

    if (imgEl.complete && imgEl.naturalWidth > 0) {
      finishReveal();
      return;
    }

    imgEl.style.transition = "none";
    imgEl.style.opacity = "0";
    if (cardEl) cardEl.classList.remove("is-img-loaded");
    imgEl.addEventListener("load", finishReveal, { once: true });
    imgEl.addEventListener("error", finishReveal, { once: true });
    vitrineRevealTimer = setTimeout(finishReveal, 2500);
  }

  function renderVitrineSlide(idx, forceImmediate = false) {
    const imgEl = document.getElementById("vitrineImage");
    const cardEl = document.getElementById("heroSlideShowcase");
    const textContentEl = document.getElementById("vitrineTextContent");
    const badgeWrapperEl = document.getElementById("vitrineBadgeWrapper");
    const titleEl = document.getElementById("vitrineTitle");
    const catEl = document.getElementById("vitrineCategory");
    const stainEl = document.getElementById("vitrineStainBadge");
    const actionEl = document.getElementById("vitrineActionBtn");
    const counterEl = document.getElementById("vitrineCounter");

    if (!activeSlides.length) {
      if (counterEl) counterEl.textContent = "00 / 00";
      if (titleEl) titleEl.textContent = "Acervo em sincronização";
      if (catEl) catEl.textContent = "HISTOLOGIA";
      if (badgeWrapperEl) badgeWrapperEl.classList.add("hidden");
      if (imgEl) imgEl.style.opacity = "0";
      return;
    }

    if (vitrineTransitioning && !forceImmediate) return;

    const nextIndex = ((idx % activeSlides.length) + activeSlides.length) % activeSlides.length;
    const slide = activeSlides[nextIndex];
    const nextWarmIndex = (nextIndex + 1) % activeSlides.length;
    if (activeSlides[nextWarmIndex]?.thumbnailUrl) {
      warmImageUrl(activeSlides[nextWarmIndex].thumbnailUrl);
    }

    const applyContent = () => {
      vitrineIndex = nextIndex;
      if (imgEl) {
        imgEl.classList.remove("hidden");
        imgEl.src = slide.thumbnailUrl;
        imgEl.alt = slide.nome;
        imgEl.onerror = function () {
          this.onerror = null;
          this.classList.add("hidden");
          if (cardEl) cardEl.classList.add("is-img-loaded");
        };
      }
      if (titleEl) titleEl.textContent = slide.nome;
      if (catEl) {
        catEl.textContent = `${slide.disciplinaLabel} · ${slide.topicoShort}`.toUpperCase();
      }
      if (stainEl && badgeWrapperEl) {
        badgeWrapperEl.classList.remove("hidden");
        stainEl.textContent = slide.stainBadge;
      }
      if (actionEl) actionEl.href = slide.link;
      if (counterEl) {
        const cur = String(vitrineIndex + 1).padStart(2, "0");
        const tot = String(activeSlides.length).padStart(2, "0");
        counterEl.textContent = `${cur} / ${tot}`;
      }
    };

    const elementsToFade = [textContentEl, badgeWrapperEl].filter(Boolean);

    if (forceImmediate) {
      applyContent();
      if (imgEl) revealVitrineImage(imgEl, cardEl, slide.thumbnailUrl);
      elementsToFade.forEach((el) => {
        el.classList.remove("opacity-0");
        el.classList.add("opacity-100");
        el.style.opacity = "1";
      });
      return;
    }

    vitrineTransitioning = true;
    if (imgEl) imgEl.style.opacity = "0";
    elementsToFade.forEach((el) => {
      el.classList.remove("opacity-100");
      el.classList.add("opacity-0");
      el.style.opacity = "0";
    });

    setTimeout(() => {
      applyContent();
      if (imgEl) revealVitrineImage(imgEl, cardEl, slide.thumbnailUrl);

      requestAnimationFrame(() => {
        elementsToFade.forEach((el) => {
          el.classList.remove("opacity-0");
          el.classList.add("opacity-100");
          el.style.opacity = "1";
        });
        setTimeout(() => {
          vitrineTransitioning = false;
        }, 120);
      });
    }, 140);
  }

  function startVitrineTimer() {
    clearInterval(vitrineTimer);
    if (!vitrineHovered && activeSlides.length > 1 && !prefersReducedMotion()) {
      vitrineTimer = setInterval(() => {
        renderVitrineSlide(vitrineIndex + 1);
      }, VITRINE_INTERVAL_MS);
    }
  }

  function stopVitrineTimer() {
    clearInterval(vitrineTimer);
    vitrineTimer = null;
  }

  function setupVitrine() {
    const prevBtn = document.getElementById("vitrinePrevBtn");
    const nextBtn = document.getElementById("vitrineNextBtn");
    const cardEl = document.getElementById("heroSlideShowcase");

    if (prevBtn) {
      prevBtn.addEventListener("click", (e) => {
        e.preventDefault();
        renderVitrineSlide(vitrineIndex - 1);
        startVitrineTimer();
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", (e) => {
        e.preventDefault();
        renderVitrineSlide(vitrineIndex + 1);
        startVitrineTimer();
      });
    }
    if (cardEl) {
      cardEl.addEventListener("mouseenter", () => {
        vitrineHovered = true;
        stopVitrineTimer();
      });
      cardEl.addEventListener("mouseleave", () => {
        vitrineHovered = false;
        startVitrineTimer();
      });
      cardEl.addEventListener("click", (e) => {
        if (e.target.closest("button, a")) return;
        const actionBtn = document.getElementById("vitrineActionBtn");
        const href = actionBtn ? actionBtn.getAttribute("href") : "";
        if (href && href !== "#") window.location.href = href;
      });
    }
  }

  // -------------------------------------------------------------------------
  // 3. LÂMINAS POPULARES (MÁX. 5 MAIS ACESSADAS DO ACERVO)
  // -------------------------------------------------------------------------
  function getTopPopularSlides(list = activeSlides) {
    if (!Array.isArray(list) || list.length === 0) return [];
    return [...list]
      .sort((a, b) => {
        const va = Number(a?.raw?.acessos ?? a?.acessos) || 0;
        const vb = Number(b?.raw?.acessos ?? b?.acessos) || 0;
        return vb - va;
      })
      .slice(0, MAX_POPULAR_VISIBLE);
  }

  function buildPopularCardHTML(slide) {
    return `
      <div
        data-slide-id="${escaparHTML(slide.id)}"
        data-slide-topic="${escaparHTML(slide.topico)}"
        class="popular-slide-card palas-card-tactile palas-card-interactive group bg-white border border-slate-200/90 rounded-2xl overflow-hidden flex flex-col justify-between cursor-pointer"
      >
        <div class="bento-card-inner flex flex-col w-full h-full">
          <div class="bento-media palas-img-skeleton-light relative w-full aspect-[4/3] bg-slate-100 overflow-hidden border-b border-slate-200/70">
            <img
              src="${escaparHTML(slide.thumbnailUrl)}"
              alt="${escaparHTML(slide.nome)}"
              class="palas-img-reveal w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
              loading="lazy"
              decoding="async"
            />
            <div class="pointer-events-none absolute inset-0 ring-1 ring-inset ring-slate-900/5"></div>
            <div class="absolute top-2.5 left-2.5">
              <span class="bg-white/95 backdrop-blur-md text-slate-800 border border-slate-200/90 text-[11px] font-sans tabular-nums font-medium px-2.5 py-0.5 rounded-md shadow-xs">
                ${escaparHTML(slide.stainBadge)}
              </span>
            </div>
          </div>

          <div class="bento-body-wrap flex-1 flex flex-col justify-between">
            <div class="p-4 sm:p-5">
              <div class="text-[11px] font-sans tracking-[0.02em] mb-1">
                <span class="text-teal-800 font-medium">${escaparHTML(slide.topicoLabel)}</span>
              </div>
              <h3 class="popular-slide-title font-serif font-bold text-base sm:text-lg text-slate-900 group-hover:text-teal-900 transition-colors leading-snug mb-1.5">
                ${escaparHTML(slide.nome)}
              </h3>
              <p class="text-xs text-slate-600 leading-relaxed font-sans">
                ${escaparHTML(slide.subtitulo)}
              </p>
            </div>

            <div class="px-4 sm:px-5 pb-4 sm:pb-5 mt-auto">
              <a
                href="${escaparHTML(slide.link)}"
                class="pt-3 border-t border-slate-100 w-full text-xs font-semibold text-teal-800 group-hover:text-teal-950 transition-colors flex items-center justify-between no-underline"
              >
                <span>Abrir no microscópio</span>
                <span class="text-slate-400 group-hover:text-teal-800 group-hover:translate-x-0.5 transition-all">&rarr;</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderPopularGrid() {
    const grid = document.getElementById("homeSlidesGrid");
    if (!grid) return;

    const visible = getTopPopularSlides(activeSlides);
    grid.setAttribute("data-count", String(visible.length));
    if (visible.length === 0) {
      grid.innerHTML = `
        <div class="col-span-full bg-white border border-dashed border-slate-200 rounded-2xl p-8 text-center text-slate-500 text-xs font-sans">
          Nenhuma lâmina ativa disponível no momento.
        </div>
      `;
    } else {
      grid.innerHTML = visible.map((slide) => buildPopularCardHTML(slide)).join("");
      grid.querySelectorAll("img").forEach((img) => {
        const mediaWrap = img.closest(".bento-media");
        const markLoaded = () => {
          img.classList.add("is-loaded");
          if (mediaWrap) mediaWrap.classList.add("is-img-loaded");
        };
        if (img.complete && img.naturalWidth > 0) {
          markLoaded();
        } else {
          img.addEventListener("load", markLoaded, { once: true });
          img.addEventListener("error", markLoaded, { once: true });
        }
      });
    }
    grid.classList.remove("popular-grid-fading");
  }

  function setupPopularSection() {
    const grid = document.getElementById("homeSlidesGrid");
    if (grid) {
      grid.addEventListener("click", (e) => {
        if (e.target.closest("a")) return;
        const card = e.target.closest("[data-slide-id]");
        if (!card) return;
        const link = card.querySelector("a");
        const href = link ? link.getAttribute("href") : "";
        if (href) window.location.href = href;
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. METADADOS E LINKS DINÂMICOS DA HOME (APENAS LÂMINAS ATIVAS)
  // -------------------------------------------------------------------------
  function updateHomeDynamicMeta() {
    const heroActiveCount = document.getElementById("heroActiveSlidesCount");
    if (heroActiveCount) {
      const n = activeSlides.length;
      heroActiveCount.textContent = `${n} ${n === 1 ? "lâmina digitalizada" : "lâminas digitalizadas"}`;
    }

    const activeTopics = new Set(activeSlides.map((s) => s.topico).filter(Boolean));
    document.querySelectorAll("[data-home-module-topic]").forEach((btn) => {
      const topic = btn.getAttribute("data-home-module-topic");
      const hasActive = activeTopics.has(topic);
      btn.classList.toggle("text-white/65", hasActive);
      btn.classList.toggle("text-white/40", !hasActive);
    });

    const defaultHref = activeSlides[0]?.link || "microscopio.html?id=cw3XGCgUwN71XdlwkUe5";
    document.querySelectorAll("[data-default-microscope-link]").forEach((el) => {
      el.setAttribute("href", defaultHref);
    });
  }

  function applySlides(nextSlides, resetIndexes = false) {
    const normalized = Array.isArray(nextSlides) ? nextSlides : [];
    const nextSignature = getSlidesSignature(normalized);
    if (!resetIndexes && lastAppliedSignature !== null && nextSignature === lastAppliedSignature) {
      return;
    }
    lastAppliedSignature = nextSignature;
    activeSlides = normalized;
    if (resetIndexes || vitrineIndex >= activeSlides.length) {
      vitrineIndex = 0;
    }
    renderHeroPlate(Date.now());
    scheduleNextHourRotation();
    renderVitrineSlide(vitrineIndex, true);
    startVitrineTimer();
    renderPopularGrid();
    updateHomeDynamicMeta();
    warmSlideCollection(activeSlides);
  }

  window.App = window.App || {};
  window.App.filtrarLaminasHome = function () {};
  window.App.rotacionarLaminasPopulares = function () {};

  // Utilitário seguro para testes locais
  window.__palasPreviewActiveSlides = function (mockList) {
    if (Array.isArray(mockList)) {
      isOverrideActive = true;
      applySlides(mockList, true);
    } else {
      isOverrideActive = false;
    }
  };

  setupHeroOpticalStage();
  setupVitrine();
  setupPopularSection();

  const unsub = subscribeActiveSlides(({ slides, loaded }) => {
    if (isOverrideActive) return;
    if (!loaded && (!slides || slides.length === 0)) {
      renderVitrineSlide(0, true);
      return;
    }
    applySlides(slides, false);
  });

  window.addEventListener("pagehide", () => {
    clearTimeout(hourlyTimer);
    clearTimeout(vitrineRevealTimer);
    stopVitrineTimer();
    if (typeof unsub === "function") unsub();
  });
}
