/**
 * sanitizer.js — Sanitização por Allowlist Estrita e Defesa contra XSS/mXSS (Palas Atlas)
 * Isola a limpeza de HTML para que o Dashboard e o Microscópio não
 * compartilhem efeitos colaterais de importação.
 */

const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "u", "sub", "sup",
  "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6",
  "span", "div", "a", "small", "mark"
]);

const DROP_WITH_CONTENT_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "svg", "math",
  "template", "noscript", "textarea", "title", "xmp", "form",
  "frame", "frameset", "meta", "link", "base", "head", "audio",
  "video", "source", "canvas", "portal"
]);

/**
 * Escapa caracteres especiais HTML para inserção segura em templates DOM e atributos.
 * @param {string|number} str - Valor bruto a escapar.
 * @returns {string} String escapada com entidades HTML.
 */
export function escaparHTML(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isSafeHref(rawHref) {
  const cleaned = String(rawHref || "").replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!cleaned) return false;
  if (cleaned.startsWith("#")) return true;
  if (cleaned.startsWith("/") && !cleaned.startsWith("//")) return true;
  const lower = cleaned.toLowerCase();
  if (lower.startsWith("https://") || lower.startsWith("http://")) return true;
  // Caminho relativo simples sem esquema (sem ':' antes da primeira '/')
  const firstSlash = cleaned.indexOf("/");
  const firstColon = cleaned.indexOf(":");
  if (firstColon === -1 || (firstSlash !== -1 && firstSlash < firstColon)) {
    return !cleaned.startsWith("//");
  }
  return false;
}

function sanitizeClassAttr(rawClass) {
  return String(rawClass || "")
    .split(/\s+/)
    .map((cls) => cls.trim())
    .filter((cls) => cls && /^[a-zA-Z0-9_:\-\/\[\]\.#%]+$/.test(cls))
    .join(" ");
}

function isPinLinkElement(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.hasAttribute("data-pin-id")) return true;
  const cls = String(el.getAttribute("class") || "");
  return /\bpin-link\b/.test(cls);
}

/**
 * Reconstrói a árvore DOM copiando estritamente tags e atributos da allowlist.
 * Elimina scripts, iframes, SVG/MathML, templates, handlers on*, inline styles e protocolos perigosos.
 */
function sanitizeDomTree(html, options = {}) {
  const { unwrapNonPinSpans = false } = options;
  if (!html || typeof html !== "string") return "";

  if (typeof DOMParser === "undefined" || typeof document === "undefined") {
    // Fallback defensivo em ambiente sem DOMParser (ex.: Node.js): remove tags com conteúdo perigoso e escapa o restante
    let text = String(html);
    let prev;
    do {
      prev = text;
      text = text.replace(/<\s*(script|style|iframe|object|embed|svg|math|template|noscript)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "");
    } while (text !== prev);
    text = text.replace(/<[^>]+>/g, "");
    return escaparHTML(text);
  }

  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const outDoc = document.implementation.createHTMLDocument("palas-sanitizer");

  const cloneCleanNode = (node) => {
    // Nó de texto puro
    if (node.nodeType === 3) {
      return outDoc.createTextNode(node.nodeValue || "");
    }
    // Ignora comentários, processing instructions, etc.
    if (node.nodeType !== 1) {
      return null;
    }

    const tag = node.tagName.toLowerCase();

    // Remove completamente tags perigosas e seus filhos
    if (DROP_WITH_CONTENT_TAGS.has(tag)) {
      return null;
    }

    // Desembrulha tags não permitidas (como blockquote, font, section) ou spans residuais sem pin-link
    const shouldUnwrap =
      !ALLOWED_TAGS.has(tag) ||
      (unwrapNonPinSpans && tag === "span" && !isPinLinkElement(node));

    if (shouldUnwrap) {
      const frag = outDoc.createDocumentFragment();
      for (const child of Array.from(node.childNodes)) {
        const cleanChild = cloneCleanNode(child);
        if (cleanChild) frag.appendChild(cleanChild);
      }
      return frag;
    }

    const cleanEl = outDoc.createElement(tag);

    // Copia estritamente atributos da allowlist
    if (node.hasAttribute("class")) {
      const safeCls = sanitizeClassAttr(node.getAttribute("class"));
      if (safeCls) cleanEl.setAttribute("class", safeCls);
    }

    if (node.hasAttribute("data-pin-id")) {
      const pinId = String(node.getAttribute("data-pin-id") || "").trim();
      if (/^[a-zA-Z0-9._-]{1,128}$/.test(pinId)) {
        cleanEl.setAttribute("data-pin-id", pinId);
      }
    }

    if (node.hasAttribute("title")) {
      cleanEl.setAttribute("title", String(node.getAttribute("title") || "").slice(0, 240));
    }

    if (node.hasAttribute("aria-label")) {
      cleanEl.setAttribute("aria-label", String(node.getAttribute("aria-label") || "").slice(0, 240));
    }

    if (node.hasAttribute("aria-hidden")) {
      const hiddenVal = String(node.getAttribute("aria-hidden") || "").toLowerCase();
      if (hiddenVal === "true" || hiddenVal === "false") {
        cleanEl.setAttribute("aria-hidden", hiddenVal);
      }
    }

    if (tag === "a" && node.hasAttribute("href")) {
      const hrefVal = String(node.getAttribute("href") || "").trim();
      if (isSafeHref(hrefVal)) {
        cleanEl.setAttribute("href", hrefVal);
        if (node.getAttribute("target") === "_blank") {
          cleanEl.setAttribute("target", "_blank");
          cleanEl.setAttribute("rel", "noopener noreferrer");
        }
      }
    }

    for (const child of Array.from(node.childNodes)) {
      const cleanChild = cloneCleanNode(child);
      if (cleanChild) cleanEl.appendChild(cleanChild);
    }

    return cleanEl;
  };

  const container = outDoc.createElement("div");
  for (const child of Array.from(parsed.body.childNodes)) {
    const cleanChild = cloneCleanNode(child);
    if (cleanChild) container.appendChild(cleanChild);
  }

  return container.innerHTML;
}

/**
 * Remove elementos e atributos potencialmente perigosos do HTML usando allowlist estrita via DOMParser.
 *
 * @param {string} html - Fragmento de HTML bruto vindo do CMS ou Firestore.
 * @returns {string} HTML sanitizado sem vetores de execução.
 */
export function removerConteudoPerigoso(html) {
  return sanitizeDomTree(html, { unwrapNonPinSpans: false });
}

/**
 * Sanitiza o HTML da descrição morfológica, removendo artefatos poluentes
 * (como spans com inline styles, blockquotes e &nbsp;) diretamente na árvore DOM
 * para evitar mutações mXSS por regex pós-sanitização.
 * Preserva estritamente os links de pinos (.pin-link ou data-pin-id) e formatações legítimas.
 *
 * @param {string} html - HTML da descrição
 * @returns {string} HTML tratado e limpo
 */
export function sanitizarHTMLDescricao(html) {
  if (!html || typeof html !== "string") return "";

  // 1. Sanitização estrita por allowlist DOM (já desembrulha blockquote e spans residuais sem pin-link, e remove inline styles)
  let limpo = sanitizeDomTree(html, { unwrapNonPinSpans: true });

  // 2. Normaliza espaços não-quebráveis e espaçamentos tipográficos
  limpo = limpo.replace(/&nbsp;/g, " ").replace(/\u00a0/g, " ");
  limpo = limpo.replace(/([a-zA-ZÀ-ÿ0-9]+)\)([ \t]*<\/span>)/gi, "$1$2)");
  limpo = limpo.replace(/([a-zA-ZÀ-ÿ0-9]+),([ \t]*<\/span>)/gi, "$1$2,");
  limpo = limpo.replace(/\s+([,.;:)])/g, "$1");
  limpo = limpo.replace(/([(])\s+/g, "$1");
  limpo = limpo.replace(/[ \t]{2,}/g, " ");

  // 3. Passada final obrigatória na árvore DOM para garantia anti-mXSS
  return sanitizeDomTree(limpo.trim(), { unwrapNonPinSpans: true });
}

/**
 * Formata o texto descritivo morfológico da lâmina com alto contraste e tipografia editorial.
 * Remove classes legadas de texto claro ou baixa opacidade e aplica sanitização DOM final
 * anti-mXSS após qualquer transformação estrutural.
 *
 * @param {string} rawInput - Texto ou HTML bruto da descrição
 * @returns {string} HTML estruturado e formatado
 */
export function formatarDescricaoMorfolgica(rawInput) {
  if (!rawInput || typeof rawInput !== "string") return "";

  // 1. Sanitização estrita inicial
  let texto = sanitizarHTMLDescricao(rawInput);

  // 2. Remove classes residuais de baixa opacidade e cores claras que quebram o contraste em modo claro
  texto = texto.replace(/\b(?:text-slate-[234]00|text-neutral-[234]00|text-zinc-[234]00|text-gray-[234]00|text-white(?:\/\d+)?|opacity-(?:[1-7]\d|80))\b/gi, "");

  // 3. Normaliza quebras estruturais para quebra de linha \n
  texto = texto
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/(?:li|div)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n");

  // Remove wrappers de lista restantes antes de dividir por linha
  texto = texto.replace(/<\/?(?:ul|ol)[^>]*>/gi, "");

  // 4. Divide o texto por quebras de linha (\r?\n)
  const linhas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (linhas.length === 0) return "";

  const blocos = [];

  for (const linhaBruta of linhas) {
    // Preserva títulos se existirem (<h[1-6] ...>Conteúdo</h[1-6]>)
    const matchH = linhaBruta.match(/^<h([1-6])[^>]*>([\s\S]*?)(?:<\/h\1>)?$/i);
    if (matchH) {
      blocos.push(`<h3 class="text-base font-serif font-bold text-slate-900 mb-3 mt-1 leading-snug">${matchH[2]}</h3>`);
      continue;
    }

    // Limpa tags <p>, <div> ou <li> de abertura/fechamento se ainda estiverem envoltas
    let linha = linhaBruta.replace(/^<(?:p|div|li)[^>]*>/i, "").replace(/<\/(?:p|div|li)>$/i, "").trim();
    if (!linha) continue;

    // Detecta se a linha inicia por marcador de lista (•, -, *, &bull;, &#8226;)
    const matchMarcador = linha.match(/^([•\-\*]|&bull;|&#8226;)\s*(.+)$/);
    // Detecta caso venha de <li> original com <strong>Termo:</strong> sem marcador explícito
    const matchForte = !matchMarcador ? linha.match(/^<(?:strong|b)>([\s\S]*?)<\/(?:strong|b)>\s*(.+)$/i) : null;

    if (matchMarcador) {
      const conteudo = matchMarcador[2].trim();
      let separadorIndex = -1;
      let dentroDeTag = false;
      for (let i = 0; i < conteudo.length; i++) {
        if (conteudo[i] === "<") dentroDeTag = true;
        else if (conteudo[i] === ">") dentroDeTag = false;
        else if (conteudo[i] === ":" && !dentroDeTag) {
          separadorIndex = i;
          break;
        }
      }

      if (separadorIndex !== -1) {
        let termo = conteudo.slice(0, separadorIndex).trim();
        let explicacao = conteudo.slice(separadorIndex + 1).trim();
        if (termo.endsWith(":")) termo = termo.slice(0, -1).trim();
        termo = termo.replace(/^<(?:strong|b)>([\s\S]*?)<\/(?:strong|b)>$/i, "$1").trim();

        blocos.push(
          `<div class="flex items-start gap-2 mb-3 text-sm leading-relaxed">\n` +
          `  <span class="text-teal-700 font-bold shrink-0 select-none leading-relaxed">•</span>\n` +
          `  <div>\n` +
          `    <span class="font-semibold text-slate-900">${termo}:</span>\n` +
          `    <span class="text-slate-700 font-normal leading-relaxed">${explicacao ? " " + explicacao : ""}</span>\n` +
          `  </div>\n` +
          `</div>`
        );
        continue;
      } else {
        blocos.push(
          `<div class="flex items-start gap-2 mb-3 text-sm leading-relaxed">\n` +
          `  <span class="text-teal-700 font-bold shrink-0 select-none leading-relaxed">•</span>\n` +
          `  <span class="text-slate-700 font-normal leading-relaxed">${conteudo}</span>\n` +
          `</div>`
        );
        continue;
      }
    } else if (matchForte && matchForte[1].endsWith(":")) {
      let termo = matchForte[1].slice(0, -1).trim();
      let explicacao = matchForte[2].trim();
      blocos.push(
        `<div class="flex items-start gap-2 mb-3 text-sm leading-relaxed">\n` +
        `  <span class="text-teal-700 font-bold shrink-0 select-none leading-relaxed">•</span>\n` +
        `  <div>\n` +
        `    <span class="font-semibold text-slate-900">${termo}:</span>\n` +
        `    <span class="text-slate-700 font-normal leading-relaxed">${explicacao ? " " + explicacao : ""}</span>\n` +
        `  </div>\n` +
        `</div>`
      );
      continue;
    }

    blocos.push(`<p class="text-slate-700 text-sm leading-relaxed mb-4">${linha}</p>`);
  }

  // 5. Sanitização final obrigatória via DOM allowlist (impede qualquer mutação mXSS)
  return removerConteudoPerigoso(blocos.join("\n"));
}

export { formatarDescricaoMorfolgica as formatarDescricaoMorfologica };

if (typeof window !== "undefined") {
  window.escaparHTML = escaparHTML;
  window.formatarDescricaoMorfolgica = formatarDescricaoMorfolgica;
  window.sanitizarHTMLDescricao = sanitizarHTMLDescricao;
}
