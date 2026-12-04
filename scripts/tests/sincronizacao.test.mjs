import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('gravação, exclusão e repetição de revisões preservam o estado editorial', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  // O PostgreSQL local recebe somente as tabelas e papéis que o Supabase fornece às migrações.
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE SCHEMA storage;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_user::text $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean);
    CREATE TABLE storage.objects(id text, bucket_id text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  `);
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter(f => f.endsWith('.sql')).sort()) {
    if (file.startsWith('06_')) {
      await db.exec(`
        INSERT INTO public.laminas (id, disciplina_id, nome, slug, status, dzi_url)
          SELECT 'a3oRvXvJpMKAtU2RE85q', disciplina_id, 'Pele editada', 'pele-editada', 'inativa', dzi_url
          FROM public.laminas WHERE id='lamina-real1';
        INSERT INTO public.laminas (id, disciplina_id, nome, slug, status, dzi_url)
          SELECT 'FFGk5d9kOAct5HIDdjQ7', disciplina_id, 'Edição antiga', 'edicao-antiga', 'inativa', 'osso_maduro_desgaste_ct_2.0.dzi'
          FROM public.laminas WHERE id='osso_maduro_desgaste_ct_2.0';
        INSERT INTO public.pinos (id,lamina_id,rotulo,x,y) VALUES ('p-ed','FFGk5d9kOAct5HIDdjQ7','Pino editado',1,2);
        INSERT INTO public.laminas_access_audit (lamina_id,ip_hash)
          VALUES ('osso_maduro_desgaste_ct_2.0','rede1'),('FFGk5d9kOAct5HIDdjQ7','rede2');
      `);
    }
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  const peleMigrada = (await db.query("SELECT nome,mpp,default_center FROM public.laminas WHERE id='lamina-real1'")).rows[0];
  assert.equal(peleMigrada.nome, 'Pele editada');
  assert.equal(Number(peleMigrada.mpp), 0.156);
  assert.deepEqual(peleMigrada.default_center, { x: 0.5, y: 0.7 });
  const osso2Migrado = (await db.query("SELECT nome, mpp, max_magnification FROM public.laminas WHERE id='osso_maduro_desgaste_ct_2.0'")).rows[0];
  assert.equal(osso2Migrado.nome, 'Edição antiga');
  assert.equal(Number(osso2Migrado.mpp), 0.625);
  assert.equal(osso2Migrado.max_magnification, 10);
  assert.equal((await db.query("SELECT id FROM public.pinos WHERE lamina_id='osso_maduro_desgaste_ct_2.0'")).rows[0].id, 'p-ed');
  assert.equal((await db.query("SELECT id FROM public.laminas_access_audit WHERE lamina_id='osso_maduro_desgaste_ct_2.0'")).rows.length, 2);
  await db.exec(`
    GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.laminas, public.pinos, public.laminas_access_audit TO anon, authenticated, service_role;
    GRANT SELECT, INSERT ON storage.objects TO authenticated, service_role;
    SET ROLE service_role;
    INSERT INTO public.laminas_access_audit (lamina_id, ip_hash, user_email_hash, suspect_score)
      VALUES ('lamina-real1', 'hash-ip', 'hash-email', 75);
    INSERT INTO storage.objects (id, bucket_id) VALUES ('rascunho_files/0/0_0.jpg', 'laminas-dzi');
  `);
  const slide = { nome: 'Teste', status: 'ativa', maxMagnification: 20, mpp: 0.312,
    questoes: [{ titulo: 'Questão de teste' }], pinos: [{ id: 'a', x: 25, y: 60, rotulo: 'Original' }] };
  const apply = (revision, data, id = 'teste') => db.query('SELECT public.sincronizar_lamina($1, $2, $3::jsonb)',
    [id, revision, data === null ? null : JSON.stringify({ revisaoEditorial: revision, ...data })]);
  assert.equal((await apply(8, { ...slide, revisaoEditorial: 7 })).rows[0].sincronizar_lamina, false);
  assert.equal((await db.query("SELECT * FROM public.revisoes_laminas WHERE lamina_id='teste'")).rows.length, 0);
  await apply(1, { ...slide, previewImage: 'preview.jpg', thumbnailUrl: 'thumb.jpg', objetivaCaptura: 4 });
  assert.deepEqual((await db.query("SELECT max_magnification,preview_image,thumbnail_url FROM public.laminas WHERE id='teste'")).rows,
    [{max_magnification:4, preview_image:'preview.jpg', thumbnail_url:'thumb.jpg'}]);
  // A falha ocorre na inserção dos pinos, depois de a substituição ter começado.
  await assert.rejects(apply(2, { ...slide, nome: 'Incompleta', pinos: [slide.pinos[0], slide.pinos[0]] }));
  assert.equal((await db.query("SELECT documento FROM public.laminas WHERE id='teste'")).rows[0].documento.nome, 'Teste');
  assert.equal((await db.query("SELECT rotulo FROM public.pinos WHERE lamina_id='teste'")).rows[0].rotulo, 'Original');
  const inactive = { ...slide, status: 'inativa' };
  const accepted = async (...args) => (await apply(...args)).rows[0].sincronizar_lamina;
  assert.equal(await accepted(2, inactive), true);
  assert.equal(await accepted(2, inactive), true);
  assert.equal(await accepted(2, slide), false);
  assert.equal(await accepted(1, slide), false);
  assert.equal((await db.query("SELECT status FROM public.laminas WHERE id='teste'")).rows[0].status, 'inativa');
  // Documentos legados com campos não canônicos ou colisão de slug devem sincronizar sem travar a fila.
  await apply(1, {
    nome: '', disciplina: '', status: 'Ativa', maxMagnification: 15, mpp: '',
    pinos: [{ id: 'p1', rotulo: 'Legado', type: 'desconhecido' }]
  }, 'pele-espessa');
  const legacyRow = (await db.query("SELECT disciplina_id, nome, status, max_magnification, mpp FROM public.laminas WHERE id='pele-espessa'")).rows[0];
  assert.equal(legacyRow.disciplina_id, 'histologia');
  assert.equal(legacyRow.nome, 'Lâmina Sem Título');
  assert.equal(legacyRow.status, 'inativa');
  assert.equal(legacyRow.max_magnification, 40);
  assert.equal(legacyRow.mpp, null);
  const legacyPin = (await db.query("SELECT x, y, type FROM public.pinos WHERE lamina_id='pele-espessa' AND id='p1'")).rows[0];
  assert.equal(Number(legacyPin.x), 0);
  assert.equal(Number(legacyPin.y), 0);
  assert.equal(legacyPin.type, 'pin');
  await db.exec('SET ROLE authenticated');
  assert.equal((await db.query("SELECT id FROM public.laminas WHERE id='pele-espessa'")).rows.length, 0);
  assert.equal((await db.query("SELECT id FROM public.laminas WHERE id='teste'")).rows.length, 0);
  assert.equal((await db.query("UPDATE public.laminas SET nome='X' RETURNING id")).rows.length, 0);
  assert.equal((await db.query("SELECT id FROM public.laminas_access_audit")).rows.length, 0);
  assert.equal((await db.query("SELECT id FROM storage.objects WHERE bucket_id='laminas-dzi'")).rows.length, 0);
  await assert.rejects(apply(3, null));
  await db.exec('SET ROLE service_role');
  const pele = 'a3oRvXvJpMKAtU2RE85q';
  const imagemUrl = 'assets/histologia/lamina-real1.dzi';
  assert.equal(await accepted(1, { status:'inativa', imagemUrl:'lamina-real1.dzi' }, pele), true);
  const projecao = (await db.query("SELECT mpp,default_center FROM public.laminas WHERE id='lamina-real1'")).rows[0];
  assert.equal(Number(projecao.mpp), 0.156);
  assert.deepEqual(projecao.default_center, peleMigrada.default_center);
  assert.deepEqual((await db.query("SELECT id,status FROM public.laminas WHERE dzi_url=$1", [imagemUrl])).rows,
    [{id:'lamina-real1',status:'inativa'}]);
  assert.equal((await db.query("SELECT slug FROM public.laminas WHERE id='lamina-real1'")).rows[0].slug,'pele-espessa');
  assert.equal(await accepted(2, null, pele), true);
  assert.equal(await accepted(2, null, pele), true);
  assert.equal(await accepted(1, {...slide,imagemUrl}, pele), false);
  assert.equal((await db.query("SELECT id FROM public.laminas WHERE dzi_url=$1", [imagemUrl])).rows.length, 0);
  await apply(3, null);
  await apply(2, slide);
  assert.equal((await db.query("SELECT id FROM public.laminas WHERE id='teste'")).rows.length, 0);
});
