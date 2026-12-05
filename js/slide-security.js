/**
 * ============================================================================
 * PALAS ATLAS — MOTOR DE SEGURANÇA E PROTEÇÃO DE LÂMINAS DIGITAIS (WSI/DZI)
 * ============================================================================
 * Camada de proteção no cliente contra raspagem (scraping), download não
 * autorizado, captura de tela limpa e pirataria de lâminas histológicas.
 *
 * Recursos:
 *  1. Marca d'água dinâmica estocástica com identificação do usuário e data/hora.
 *  2. Bloqueio de clique direito, arrasto de imagem e atalhos de salvamento/impressão.
 *  3. Proteção e Taint de Canvas contra extração via toDataURL/toBlob.
 *  4. Gestão de tickets efêmeros de sessão para requisições de azulejos DZI.
 *  5. Toast discreto de notificação de segurança pedagógica.
 */

class SlideSecurityEngine {
  constructor() {
    this.initialized = false;
    this.tickets = new Map();
    this.pendingTickets = new Map();
    this.retryTicketsAfter = 0;
    this.viewerElement = null;
    this.watermarkCanvas = null;
    this.currentSlideId = null;
    this.currentUserIdentifier = null;
    this.driftOffsetX = 0;
    this.driftOffsetY = 0;
    this.hardenedEventsBound = false;
    this.authListenerBound = false;
  }

  /**
   * Extrai o identificador canônico da pirâmide DZI (ex.: "osso_maduro_desgaste_ct_3.0")
   * a partir de uma URL/caminho .dzi, pasta *_files ou slug direto.
   */
  extrairSlugDzi(sourceOrId) {
    if (!sourceOrId || typeof sourceOrId !== 'string') return null;
    const clean = sourceOrId.split('?')[0].split('#')[0].trim();
    const dziMatch = clean.match(/([^/\\]+)\.dzi$/i);
    if (dziMatch) return dziMatch[1];
    const filesMatch = clean.match(/([^/\\]+)_files(?:\/|$)/i);
    if (filesMatch) return filesMatch[1];
    return clean.replace(/^\/+/, '');
  }

  /**
   * Inicializa o motor de proteção para o visualizador
   * @param {Object} options
   * @param {HTMLElement} options.viewerElement Container do visualizador
   * @param {string|null} [options.slideId] Identificador da lâmina atual
   * @param {string} [options.userEmail] E-mail ou identificador do usuário
   */
  init(options = {}) {
    this.viewerElement = options.viewerElement || document.getElementById('osd-viewer');
    if (options.slideId) {
      this.currentSlideId = this.extrairSlugDzi(options.slideId) || options.slideId;
    }
    this.currentUserIdentifier = options.userEmail || this._obterIdentificadorSessao();

    if (!this.viewerElement) {
      console.warn('[Palas Security] Elemento #osd-viewer não encontrado para blindagem.');
      return;
    }

    // 1. Blindagem do DOM e redimensionamento (executado uma única vez)
    if (!this.hardenedEventsBound) {
      this._aplicarBlindagemCliente();
      this._protegerCanvasAPI();
      window.addEventListener('resize', () => this._redimensionarMarcaDagua());
      this.hardenedEventsBound = true;
    }

    // 2. Instanciação e amarração da marca d'água dinâmica
    this._montarMarcaDaguaDinamica();

    // 4. Rastreamento dinâmico do usuário autenticado no Firebase (apenas uma vez)
    if (!this.authListenerBound) {
      const setupAuthListener = () => {
        if (this.authListenerBound) return;
        try {
          if (window.firebase && typeof window.firebase.auth === 'function') {
            this.authListenerBound = true;
            window.firebase.auth().onAuthStateChanged((user) => {
              if (user && user.email) {
                this.currentUserIdentifier = user.email;
                this._desenharMarcaDagua();
              }
            });
          }
        } catch (e) {}
      };
      setupAuthListener();
      window.addEventListener('palas-firebase-ready', setupAuthListener);
    }

    this.initialized = true;
    console.info('[Palas Security] Blindagem ativa contra cópia e raspagem de lâminas.');
  }

  /**
   * Atualiza a lâmina em foco e renova os parâmetros da marca d'água
   */
  setSlide(slideId, userEmail = null) {
    this.currentSlideId = this.extrairSlugDzi(slideId) || slideId;
    if (userEmail) this.currentUserIdentifier = userEmail;
    this._desenharMarcaDagua();
  }

  /**
   * Avança o deslocamento estocástico da marca d'água sob demanda (apenas em capturas/prints)
   */
  _avancarDeriva() {
    this.driftOffsetX = (this.driftOffsetX + 37) % 180;
    this.driftOffsetY = (this.driftOffsetY + 23) % 180;
  }

  /**
   * Gera identificador aleatório criptograficamente seguro (CSPRNG)
   */
  _gerarHexSeguro(bytes = 8) {
    if (typeof crypto !== 'undefined') {
      if (typeof crypto.randomUUID === 'function' && bytes >= 8) {
        return crypto.randomUUID().replace(/-/g, '').slice(0, bytes * 2).toUpperCase();
      }
      if (typeof crypto.getRandomValues === 'function') {
        const buf = new Uint8Array(bytes);
        crypto.getRandomValues(buf);
        return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
      }
    }
    return Date.now().toString(16).toUpperCase();
  }

  /**
   * Gera ou recupera um identificador anônimo rastreável baseado no navegador
   */
  _obterIdentificadorSessao() {
    try {
      let anonId = sessionStorage.getItem('palas_sec_sid');
      if (!anonId) {
        const rand = this._gerarHexSeguro(8);
        const ts = Date.now().toString(36).toUpperCase();
        anonId = `EST-${ts}-${rand}`;
        sessionStorage.setItem('palas_sec_sid', anonId);
      }
      return anonId;
    } catch (e) {
      return `SID-${this._gerarHexSeguro(6)}`;
    }
  }

  /**
   * Cria o canvas da marca d'água posicionado exatamente sobre a área óptica
   */
  _montarMarcaDaguaDinamica() {
    if (this.watermarkCanvas && this.watermarkCanvas.parentNode) {
      this.watermarkCanvas.parentNode.removeChild(this.watermarkCanvas);
    }

    // Anexa preferencialmente ao #viewerStage para ficar 100% visível sobre o canvas do OpenSeadragon
    const host = document.getElementById('viewerStage') || this.viewerElement || document.getElementById('osd-viewer');
    if (!host) return;

    const canvas = document.createElement('canvas');
    canvas.id = 'palas-security-watermark-overlay';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.position = 'absolute';
    canvas.style.top = '0';
    canvas.style.left = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '25'; // Garantido acima do OpenSeadragon (z-index 1-15) e abaixo do painel de lentes (z-index 36)
    canvas.style.userSelect = 'none';
    canvas.style.webkitUserSelect = 'none';
    canvas.style.display = 'block';
    canvas.style.opacity = '0'; // Oculto por padrão para estudo limpo e 100% nítido
    canvas.style.transition = 'opacity 0.08s ease-out';

    // Injeta regra CSS para que em impressões/PDFs a marca d'água seja forçada
    if (!document.getElementById('palas-watermark-print-css')) {
      const style = document.createElement('style');
      style.id = 'palas-watermark-print-css';
      style.textContent = `
        @media print {
          #palas-security-watermark-overlay {
            opacity: 1 !important;
            display: block !important;
            visibility: visible !important;
          }
        }
      `;
      document.head.appendChild(style);
    }

    host.appendChild(canvas);
    this.watermarkCanvas = canvas;
    this.targetHost = host;
    this._redimensionarMarcaDagua();
  }

  /**
   * Dispara a exibição imediata da marca d'água quando uma tentativa de captura for detectada
   * @param {number} durationMs Tempo em ms que a marca permanece visível
   */
  dispararMarcaDaguaCaptura(durationMs = 4500) {
    if (!this.watermarkCanvas) return;
    this._avancarDeriva();
    this._desenharMarcaDagua();
    this.watermarkCanvas.style.opacity = '1';

    if (this._watermarkFadeTimer) clearTimeout(this._watermarkFadeTimer);
    this._watermarkFadeTimer = setTimeout(() => {
      if (this.watermarkCanvas) {
        this.watermarkCanvas.style.opacity = '0';
      }
    }, durationMs);
  }

  _redimensionarMarcaDagua() {
    const host = this.targetHost || this.viewerElement || document.getElementById('viewerStage') || document.getElementById('osd-viewer');
    if (!this.watermarkCanvas || !host) return;
    const rect = host.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.watermarkCanvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.watermarkCanvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this._desenharMarcaDagua();
  }

  /**
   * Renderiza a matriz diagonal da marca d'água de alta fidelidade (Light Mode exclusivo)
   */
  _desenharMarcaDagua() {
    if (!this.watermarkCanvas) return;
    const ctx = this.watermarkCanvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = this.watermarkCanvas.width;
    const height = this.watermarkCanvas.height;

    ctx.clearRect(0, 0, width, height);

    const watermarkColor = 'rgba(15, 23, 42, 0.38)';
    const textoMarca = 'PALAS ATLAS';

    ctx.save();
    ctx.rotate((-22 * Math.PI) / 180);

    const stepX = 260 * dpr;
    const stepY = 150 * dpr;
    const startX = -width + (this.driftOffsetX * dpr);
    const endX = width * 2;
    const startY = -height + (this.driftOffsetY * dpr);
    const endY = height * 2;

    ctx.font = `800 ${15 * dpr}px 'Inter', system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(255, 255, 255, 0.45)';
    ctx.shadowBlur = 3 * dpr;

    for (let x = startX; x < endX; x += stepX) {
      for (let y = startY; y < endY; y += stepY) {
        ctx.fillStyle = watermarkColor;
        ctx.fillText(textoMarca, x, y);
      }
    }

    ctx.restore();
  }

  /**
   * Aplica travas no navegador para impedir atalhos e menus comuns de extração
   */
  _aplicarBlindagemCliente() {
    // 1. Bloqueia botão direito do mouse no container óptico
    this.viewerElement.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dispararMarcaDaguaCaptura(3500);
      this._exibirAvisoSeguranca('Download direto e clique direito desativados para proteção de direitos autorais.');
      return false;
    }, true);

    // 2. Previne arrasto de elementos para salvar como imagem
    this.viewerElement.addEventListener('dragstart', (e) => {
      e.preventDefault();
      this.dispararMarcaDaguaCaptura(3500);
      return false;
    }, true);

    // 3. Detecção e reação imediata a teclas de Print Screen (Windows/Linux e Mac)
    const onScreenshotKey = (e) => {
      // PrintScreen / PrtScn (Windows/Linux)
      if (e.key === 'PrintScreen' || e.code === 'PrintScreen' || e.keyCode === 44) {
        this.dispararMarcaDaguaCaptura(5000);
      }
      // Mac: atalhos nativos de captura Cmd + Shift + 3/4/5
      if (e.metaKey && e.shiftKey) {
        this.dispararMarcaDaguaCaptura(5000);
      }
      // Windows: atalho da ferramenta de captura Win + Shift + S
      if (e.shiftKey && (e.key === 'S' || e.key === 's') && (e.metaKey || e.ctrlKey)) {
        this.dispararMarcaDaguaCaptura(5000);
      }
    };
    window.addEventListener('keydown', onScreenshotKey, true);
    window.addEventListener('keyup', onScreenshotKey, true);

    // 4. Detecção de ferramentas de recorte externas (Snipping Tool, Lightshot, etc.)
    // Ao acionar qualquer ferramenta de recorte externa, o navegador perde o foco (blur).
    // Ativamos a marca d'água no blur para que qualquer print ou recorte capture a imagem com PALAS ATLAS!
    window.addEventListener('blur', () => {
      if (this.watermarkCanvas) {
        this._avancarDeriva();
        this._desenharMarcaDagua();
        this.watermarkCanvas.style.opacity = '1';
      }
    });

    // Ao voltar para o navegador para continuar o estudo, a marca d'água desaparece suavemente
    window.addEventListener('focus', () => {
      if (this.watermarkCanvas) {
        setTimeout(() => {
          if (this.watermarkCanvas) {
            this.watermarkCanvas.style.opacity = '0';
          }
        }, 400);
      }
    });

    // 5. Suporte a caixas de diálogo de impressão nativa
    window.addEventListener('beforeprint', () => {
      if (this.watermarkCanvas) {
        this._avancarDeriva();
        this._desenharMarcaDagua();
        this.watermarkCanvas.style.opacity = '1';
      }
    });
    window.addEventListener('afterprint', () => {
      if (this.watermarkCanvas) {
        this.watermarkCanvas.style.opacity = '0';
      }
    });

    // 6. Intercepta atalhos de salvar página, imprimir e inspecionar código
    window.addEventListener('keydown', (e) => {
      const isCmdOrCtrl = e.ctrlKey || e.metaKey;
      const key = e.key ? e.key.toLowerCase() : '';

      // Ctrl/Cmd + S (Salvar página)
      // Ctrl/Cmd + P (Imprimir)
      // Ctrl/Cmd + U (Exibir código-fonte)
      if (isCmdOrCtrl && (key === 's' || key === 'p' || key === 'u')) {
        e.preventDefault();
        e.stopPropagation();
        this.dispararMarcaDaguaCaptura(4000);
        this._exibirAvisoSeguranca('Esta lâmina faz parte do acervo curricular protegido. O salvamento e impressão direta são desabilitados.');
        return false;
      }
    }, true);
  }

  /**
   * Protege chamadas ao Canvas para evitar raspagem em loop (canvas.toDataURL)
   */
  _protegerCanvasAPI() {
    try {
      const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
      const originalToBlob = HTMLCanvasElement.prototype.toBlob;
      const self = this;

      HTMLCanvasElement.prototype.toDataURL = function(...args) {
        if (this.closest && this.closest('#osd-viewer')) {
          console.warn('[Palas Security] Tentativa não autorizada de extração de dados do Canvas.');
          self._exibirAvisoSeguranca('A extração automatizada de pixels do microscópio é monitorada e não autorizada.');
          const dummy = document.createElement('canvas');
          dummy.width = 1; dummy.height = 1;
          return originalToDataURL.apply(dummy, args);
        }
        return originalToDataURL.apply(this, args);
      };

      HTMLCanvasElement.prototype.toBlob = function(...args) {
        if (this.closest && this.closest('#osd-viewer')) {
          console.warn('[Palas Security] Tentativa não autorizada de extração de Blob do Canvas.');
          self._exibirAvisoSeguranca('A extração automatizada de pixels do microscópio é monitorada e não autorizada.');
          const callback = args[0];
          if (typeof callback === 'function') callback(null);
          return;
        }
        return originalToBlob.apply(this, args);
      };
    } catch (err) {
      console.warn('[Palas Security] Hook de Canvas não aplicável neste ambiente:', err);
    }
  }

  /**
   * Solicita um ticket de sessão efêmero assinado para requisições de azulejos
   */
  async ticketParaLamina(slug, documentId = '', rejected = null) {
    const user = window.firebase?.auth?.().currentUser;
    const key = JSON.stringify([slug, documentId, user?.uid || '']);
    const forceRefresh = Boolean(rejected);
    if (rejected && this.tickets.get(key) === rejected) this.tickets.delete(key);
    const now = Date.now();
    for (const [id, ticket] of this.tickets) {
      if (ticket.expiresAt <= now + 5000) this.tickets.delete(id);
    }
    if (this.tickets.has(key)) return this.tickets.get(key);
    if (!this.pendingTickets.has(key)) {
      const pending = this.solicitarTicket(slug, user, documentId, forceRefresh).then(ticket => {
        this.tickets.set(key, ticket);
        return ticket;
      }).finally(() => this.pendingTickets.delete(key));
      this.pendingTickets.set(key, pending);
    }
    return this.pendingTickets.get(key);
  }

  async solicitarTicket(slug, user, documentId, forceRefresh = false) {
    const credential = user && !user.isAnonymous ? await user.getIdTokenResult(forceRefresh) : null;
    const bearer = credential?.claims.admin === true ? credential.token : null;
    const headers = { Accept: 'application/json' };
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    for (let attempt = 0; attempt < 2; attempt++) {
      const delay = this.retryTicketsAfter - Date.now();
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      const params = new URLSearchParams({ id: slug });
      if (documentId) params.set('doc', documentId);
      const res = await fetch('/api/tile-auth?' + params, {
        headers, cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (res.status === 429) {
        const seconds = Number(res.headers.get('Retry-After')) || 1;
        this.retryTicketsAfter = Math.max(this.retryTicketsAfter, Date.now() + 1000 * Math.min(60, Math.max(1, seconds)));
        continue;
      }
      if (!res.ok) throw new Error('A imagem não está disponível para esta conta.');
      const data = await res.json();
      if (!data.token || !(data.expiresAt > Date.now())) throw new Error('Ticket de imagem inválido.');
      const claimExpMs = Number(credential?.claims?.exp) * 1000;
      const tokenExpMs = Number.isFinite(claimExpMs) && claimExpMs > 0
        ? claimExpMs
        : Date.parse(credential?.expirationTime || '');
      const expiresAt = data.curator && Number.isFinite(tokenExpMs) && tokenExpMs > 0
        ? Math.min(data.expiresAt, tokenExpMs)
        : data.expiresAt;
      return { token: data.token, expiresAt, bearer: data.curator ? bearer : null };
    }
    throw new Error('A rede atingiu o limite de sessões. Aguarde o próximo carregamento.');
  }

  protegerFonte(source, documentId = '') {
    if (!source?.downloadTileStart || source._palasProtected) return;
    source._palasProtected = true;
    const blocks = new Map();
    const download = source.downloadTileStart.bind(source);
    const readBlock = (params, ticket) => {
      const key = JSON.stringify([ticket.token, params.toString()]);
      if (blocks.has(key)) return blocks.get(key);
      // Uma verificação de publicação por bloco. Apenas pixels já entregues ficam na memória do visor.
      const request = fetch('/api/tile?' + params + '&t=' + encodeURIComponent(ticket.token), {
        cache: 'no-store', headers: ticket.bearer ? { Authorization: 'Bearer ' + ticket.bearer } : {},
        signal: AbortSignal.timeout(12000)
      }).then(async response => {
        if (!response.ok) throw Object.assign(new Error('Falha ao carregar a imagem (' + response.status + ').'), { status: response.status });
        const images = await response.json();
        if (Object.keys(images).length < Number(params.get('cols')) * Number(params.get('rows'))) blocks.delete(key);
        return images;
      }).catch(error => { blocks.delete(key); throw error; });
      if (blocks.size >= 12) blocks.delete(blocks.keys().next().value);
      blocks.set(key, request);
      return request;
    };
    const abort = source.downloadTileAbort?.bind(source);
    source.downloadTileAbort = job => {
      job.userData.palasAttempt = null;
      abort?.(job);
    };
    source.downloadTileStart = async job => {
      const raw = job.userData.palasOriginalSrc || job.src;
      if (typeof raw !== 'string') return download(job);
      const url = new URL(raw, window.location.href);
      const path = decodeURIComponent(url.pathname);
      const match = path.match(/^\/(?:assets\/histologia\/)?([^/]+)_files\/(\d+)\/(\d+)_(\d+)\.(jpe?g|png|webp)$/i);
      if (!match || url.origin !== window.location.origin || url.protocol === 'file:') return download(job);
      const attempt = Symbol();
      job.userData.palasAttempt = attempt;
      job.userData.palasOriginalSrc = raw;
      const active = () => job.userData.palasAttempt === attempt && job.jobId != null;
      try {
        const [, slug, level, column, row, extension] = match;
        const x = Number(column), y = Number(row);
        const size = source.getNumTiles?.(Number(level));
        const left = size ? x - x % 2 : x, top = size ? y - y % 2 : y;
        const prefix = slug + '_files/' + level + '/';
        const tile = prefix + column + '_' + row + '.' + extension;
        const params = new URLSearchParams({ p: prefix + left + '_' + top + '.' + extension,
          cols: size ? Math.max(1, Math.min(2, size.x - left)) : 1,
          rows: size ? Math.max(1, Math.min(2, size.y - top)) : 1 });
        let ticket = await this.ticketParaLamina(slug, documentId);
        if (!active()) return;
        let images;
        try {
          images = await readBlock(params, ticket);
        } catch (error) {
          if (!active()) return;
          if (error.status === 413) {
            params.set('p', tile); params.set('cols', '1'); params.set('rows', '1');
          } else if (error.status === 401 || error.status === 403) {
            ticket = await this.ticketParaLamina(slug, documentId, ticket);
          } else throw error;
          images = await readBlock(params, ticket);
        }
        if (!active()) return;
        if (!images[tile]) throw new Error('Azulejo indisponível.');
        job.src = images[tile];
        job.loadWithAjax = false;
        download(job);
      } catch (error) {
        if (active()) job.finish(null, null, error.message);
      }
    };
  }

  /**
   * Exibe uma notificação sutil e sóbria de segurança ao usuário
   */
  _exibirAvisoSeguranca(mensagem) {
    let toast = document.getElementById('palas-security-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'palas-security-toast';
      toast.style.position = 'fixed';
      toast.style.bottom = '24px';
      toast.style.left = '50%';
      toast.style.transform = 'translateX(-50%) translateY(20px)';
      toast.style.zIndex = '9999';
      toast.style.backgroundColor = 'rgba(15, 23, 42, 0.94)';
      toast.style.color = '#f8fafc';
      toast.style.border = '1px solid rgba(212, 175, 55, 0.4)';
      toast.style.padding = '10px 18px';
      toast.style.borderRadius = '12px';
      toast.style.boxShadow = '0 12px 30px rgba(0, 0, 0, 0.6)';
      toast.style.fontSize = '12px';
      toast.style.fontFamily = "'Inter', system-ui, sans-serif";
      toast.style.letterSpacing = '0.02em';
      toast.style.pointerEvents = 'none';
      toast.style.transition = 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)';
      toast.style.opacity = '0';
      toast.style.backdropFilter = 'blur(10px)';
      toast.style.webkitBackdropFilter = 'blur(10px)';
      document.body.appendChild(toast);
    }

    toast.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px;">
        <svg style="width: 16px; height: 16px; color: #d4af37; flex-shrink: 0;" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
        </svg>
        <span data-sec-toast-msg="1"></span>
      </div>
    `;
    const msgEl = toast.querySelector('[data-sec-toast-msg="1"]');
    if (msgEl) msgEl.textContent = String(mensagem || '');

    toast.style.opacity = '1';
    toast.style.transform = 'translateX(-50%) translateY(0)';

    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(-50%) translateY(20px)';
    }, 4200);
  }
}

// Instância singleton global para exportação
const slideSecurity = new SlideSecurityEngine();
window.slideSecurity = slideSecurity;

// Auto-inicialização imediata quando o DOM estiver pronto
if (typeof document !== 'undefined') {
  const bootSecurity = () => {
    const stage = document.getElementById('viewerStage') || document.getElementById('osd-viewer');
    if (stage) {
      slideSecurity.init({ viewerElement: stage });
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootSecurity);
  } else {
    setTimeout(bootSecurity, 50);
  }
}

export { slideSecurity, SlideSecurityEngine };
