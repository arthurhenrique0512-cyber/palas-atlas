-- A revisão também existe para lâminas excluídas: uma repetição antiga não as recria.
CREATE TABLE public.revisoes_laminas (
  lamina_id text PRIMARY KEY,
  revisao bigint NOT NULL CHECK (revisao > 0)
);
ALTER TABLE public.revisoes_laminas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.revisoes_laminas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.revisoes_laminas TO service_role;

ALTER TABLE public.laminas ADD COLUMN documento jsonb;
ALTER TABLE public.laminas ALTER COLUMN mpp TYPE numeric;
ALTER TABLE public.laminas DROP CONSTRAINT laminas_max_magnification_check;
ALTER TABLE public.laminas ADD CHECK (max_magnification IN (4,10,20,40,60,100));
-- O identificador usado em questões e textos é local à lâmina.
ALTER TABLE public.pinos DROP CONSTRAINT pinos_pkey;
ALTER TABLE public.pinos ADD PRIMARY KEY (lamina_id, id);

-- Os consumidores SQL e o importador de imagens usam os IDs da carga inicial.
CREATE FUNCTION public.id_relacional_lamina(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE $1
    WHEN 'a3oRvXvJpMKAtU2RE85q' THEN 'lamina-real1'
    WHEN '96ZYqoM2SV8p4fB2QgeM' THEN 'osso_maduro_desgaste_ct'
    WHEN 'FFGk5d9kOAct5HIDdjQ7' THEN 'osso_maduro_desgaste_ct_2.0'
    WHEN 'cw3XGCgUwN71XdlwkUe5' THEN 'osso_maduro_desgaste_ct_3.0'
    ELSE $1 END
$$;

-- Consolida cópias criadas pelo sincronizador antigo. A cópia editorial possui
-- o status e os pinos mais recentes. Conserva a auditoria das duas identidades.
ALTER TABLE public.pinos DROP CONSTRAINT pinos_lamina_id_fkey,
  ADD FOREIGN KEY (lamina_id) REFERENCES public.laminas(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE public.laminas_access_audit DROP CONSTRAINT laminas_access_audit_lamina_id_fkey,
  ADD FOREIGN KEY (lamina_id) REFERENCES public.laminas(id) ON UPDATE CASCADE ON DELETE CASCADE;
DO $$
DECLARE par record; slug_base text;
BEGIN
  FOR par IN SELECT id, public.id_relacional_lamina(id) AS canonico FROM public.laminas
             WHERE id <> public.id_relacional_lamina(id) LOOP
    SELECT base.slug INTO slug_base FROM public.laminas base JOIN public.laminas ed
      ON ed.disciplina_id = base.disciplina_id AND ed.id = par.id WHERE base.id = par.canonico;
    UPDATE public.laminas_access_audit SET lamina_id = par.id WHERE lamina_id = par.canonico;
    UPDATE public.laminas ed SET
      dzi_url = base.dzi_url,
      -- O sincronizador anterior não escrevia mpp, objetiva nem centro. Os valores
      -- padrão da cópia não descrevem a captura que deu origem à pirâmide.
      max_magnification = CASE WHEN (ed.mpp IS NULL OR ed.mpp = 0.25) AND (ed.max_magnification IS NULL OR ed.max_magnification = 40)
                          THEN coalesce(base.max_magnification, ed.max_magnification) ELSE ed.max_magnification END,
      mpp = CASE WHEN ed.mpp IS NULL OR ed.mpp = 0.25 THEN coalesce(base.mpp, ed.mpp) ELSE ed.mpp END,
      default_center = CASE WHEN ed.default_center IS NULL OR ed.default_center = '{"x":0.5,"y":0.5}'::jsonb
                        THEN coalesce(base.default_center, ed.default_center) ELSE ed.default_center END,
      preview_image = coalesce(ed.preview_image, base.preview_image),
      thumbnail_url = coalesce(ed.thumbnail_url, base.thumbnail_url),
      specimen = coalesce(ed.specimen, base.specimen)
    FROM public.laminas base
    WHERE ed.id = par.id AND base.id = par.canonico
      AND regexp_replace(trim(ed.dzi_url), '^/?assets/histologia/', '') =
          regexp_replace(trim(base.dzi_url), '^/?assets/histologia/', '');
    DELETE FROM public.laminas WHERE id = par.canonico;
    UPDATE public.laminas SET id = par.canonico, slug = coalesce(slug_base, slug) WHERE id = par.id;
  END LOOP;
END $$;

CREATE FUNCTION public.sincronizar_lamina(p_id text, p_revision bigint, p_documento jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  disciplina_raw text := lower(coalesce(nullif(trim(p_documento->>'disciplina'), ''), 'histologia'));
  disciplina text;
  topico text;
  nome_limpo text;
  coloracao_limpa text;
  status_raw text;
  status_limpo text;
  mag_raw text;
  mag_limpa int;
  mpp_raw text;
  mpp_limpo numeric;
  slug_limpo text;
  id_canonico text := public.id_relacional_lamina(p_id);
  dzi_original text := CASE WHEN id_canonico <> p_id THEN 'assets/histologia/' || id_canonico || '.dzi' END;
  imagem text := coalesce(nullif(trim(p_documento->>'imagemUrl'), ''), nullif(trim(p_documento->>'dziUrl'), ''),
    nullif(trim(p_documento->>'imageUrl'), ''), nullif(trim(p_documento->>'caminhoImagemBase'), ''), dzi_original, '');
BEGIN
  p_id := id_canonico;
  IF p_documento IS NOT NULL AND
     (p_documento->'revisaoEditorial') IS DISTINCT FROM to_jsonb(p_revision) THEN
    RETURN false;
  END IF;
  INSERT INTO public.revisoes_laminas AS atual (lamina_id, revisao) VALUES (p_id, p_revision)
  ON CONFLICT (lamina_id) DO UPDATE SET revisao = EXCLUDED.revisao
    WHERE atual.revisao < EXCLUDED.revisao;
  IF NOT FOUND THEN
    RETURN (SELECT revisao = p_revision FROM public.revisoes_laminas WHERE lamina_id = p_id)
      AND CASE WHEN p_documento IS NULL THEN NOT EXISTS (SELECT FROM public.laminas WHERE id = p_id)
               ELSE EXISTS (SELECT FROM public.laminas WHERE id = p_id AND documento = p_documento) END;
  END IF;
  IF p_documento IS NULL THEN
    DELETE FROM public.laminas WHERE id = p_id;
    RETURN true;
  END IF;

  SELECT id INTO disciplina FROM public.disciplinas WHERE id = disciplina_raw;
  IF disciplina IS NULL THEN
    disciplina := 'histologia';
  END IF;

  -- Alguns tópicos do CMS ainda não fazem parte do catálogo relacional.
  -- Seu identificador original e todos os campos editoriais ficam no documento integral.
  SELECT id INTO topico FROM public.topicos
    WHERE id = lower(trim(coalesce(p_documento->>'topico', ''))) AND disciplina_id = disciplina;

  nome_limpo := coalesce(nullif(trim(p_documento->>'nome'), ''), 'Lâmina Sem Título');
  coloracao_limpa := coalesce(nullif(trim(p_documento->>'coloracao'), ''), 'H&E');
  status_raw := p_documento->>'status';
  status_limpo := CASE WHEN status_raw IN ('ativa', 'inativa', 'rascunho') THEN status_raw ELSE 'inativa' END;

  mag_raw := trim(coalesce(p_documento->>'objetivaCaptura', p_documento->>'maxMagnification', ''));
  mag_limpa := CASE
    WHEN mag_raw IN ('4', '10', '20', '40', '60', '100') THEN mag_raw::int
    ELSE 40
  END;

  mpp_raw := trim(coalesce(p_documento->>'mpp', ''));
  mpp_limpo := CASE
    WHEN mpp_raw ~ '^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' AND mpp_raw::numeric > 0 THEN mpp_raw::numeric
    ELSE NULL
  END;

  SELECT slug INTO slug_limpo FROM public.laminas WHERE id = p_id AND disciplina_id = disciplina;
  slug_limpo := coalesce(slug_limpo, lower(p_id));
  IF EXISTS (SELECT 1 FROM public.laminas WHERE disciplina_id = disciplina AND slug = slug_limpo AND id <> p_id) THEN
    slug_limpo := slug_limpo || '-' || substr(md5(p_id), 1, 6);
  END IF;

  IF imagem ~* '^(/?assets/histologia/)?[^/:]+\.(dzi|jpe?g|png|webp)([?#].*)?$' THEN
    imagem := 'assets/histologia/' || regexp_replace(imagem, '^/?assets/histologia/', '');
  END IF;
  INSERT INTO public.laminas
    (id, disciplina_id, topico_id, nome, slug, coloracao, dzi_url, descricao_html,
     status, max_magnification, mpp, documento, preview_image, thumbnail_url, default_center)
  VALUES (p_id, disciplina, topico, nome_limpo, slug_limpo,
    coloracao_limpa,
    imagem,
    p_documento->>'descricaoHTML', status_limpo,
    mag_limpa, mpp_limpo, p_documento, nullif(p_documento->>'previewImage', ''), nullif(p_documento->>'thumbnailUrl', ''),
    coalesce(nullif(p_documento->'defaultCenter','null'::jsonb), '{"x":0.5,"y":0.5}'::jsonb))
  ON CONFLICT (id) DO UPDATE SET
    disciplina_id = EXCLUDED.disciplina_id, slug = EXCLUDED.slug, topico_id = EXCLUDED.topico_id, nome = EXCLUDED.nome,
    coloracao = EXCLUDED.coloracao, dzi_url = EXCLUDED.dzi_url, descricao_html = EXCLUDED.descricao_html,
    preview_image = coalesce(EXCLUDED.preview_image,
        CASE WHEN laminas.dzi_url = EXCLUDED.dzi_url THEN laminas.preview_image END),
    thumbnail_url = coalesce(EXCLUDED.thumbnail_url,
        CASE WHEN laminas.dzi_url = EXCLUDED.dzi_url THEN laminas.thumbnail_url END),
    default_center = CASE WHEN laminas.dzi_url = EXCLUDED.dzi_url AND NOT (p_documento ? 'defaultCenter')
                     THEN laminas.default_center ELSE EXCLUDED.default_center END,
    status = EXCLUDED.status, max_magnification = CASE WHEN laminas.dzi_url = EXCLUDED.dzi_url AND mag_raw = ''
                     THEN laminas.max_magnification ELSE EXCLUDED.max_magnification END,
    mpp = CASE WHEN laminas.dzi_url = EXCLUDED.dzi_url AND (mag_raw = '' OR laminas.max_magnification = EXCLUDED.max_magnification)
               AND NOT (p_documento ? 'mpp') THEN laminas.mpp ELSE EXCLUDED.mpp END,
    documento = EXCLUDED.documento, updated_at = now();

  DELETE FROM public.pinos WHERE lamina_id = p_id;
  INSERT INTO public.pinos
    (lamina_id, id, rotulo, x, y, zoom, descricao, type, radius, angle, end_x, end_y, stroke_color, fill_color, ordem)
  SELECT p_id,
    coalesce(nullif(trim(pin->>'id'), ''), 'pin_' || pos),
    coalesce(nullif(trim(pin->>'rotulo'), ''), nullif(trim(pin->>'nome'), ''), 'P' || pos),
    CASE WHEN trim(coalesce(pin->>'x', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN (pin->>'x')::numeric ELSE 0 END,
    CASE WHEN trim(coalesce(pin->>'y', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN (pin->>'y')::numeric ELSE 0 END,
    CASE WHEN trim(coalesce(pin->>'zoom', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN (pin->>'zoom')::numeric ELSE NULL END,
    pin->>'descricao',
    CASE WHEN pin->>'type' IN ('pin', 'arrow', 'circle') THEN pin->>'type' ELSE 'pin' END,
    CASE WHEN trim(coalesce(pin->>'radius', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN (pin->>'radius')::numeric ELSE NULL END,
    CASE WHEN trim(coalesce(pin->>'angle', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN (pin->>'angle')::numeric ELSE NULL END,
    CASE WHEN trim(coalesce(pin->>'endX', pin->>'end_x', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN coalesce(pin->>'endX', pin->>'end_x')::numeric ELSE NULL END,
    CASE WHEN trim(coalesce(pin->>'endY', pin->>'end_y', '')) ~ '^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' THEN coalesce(pin->>'endY', pin->>'end_y')::numeric ELSE NULL END,
    coalesce(nullif(trim(pin->>'stroke_color'), ''), '#d4af37'),
    pin->>'fill_color',
    pos - 1
  FROM jsonb_array_elements(coalesce(nullif(p_documento->'pinos','null'::jsonb),'[]'::jsonb))
    WITH ORDINALITY AS p(pin,pos);
  RETURN true;
END $$;
GRANT SELECT ON public.disciplinas, public.topicos TO service_role;
REVOKE ALL ON FUNCTION public.sincronizar_lamina(text,bigint,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sincronizar_lamina(text,bigint,jsonb) TO service_role;
