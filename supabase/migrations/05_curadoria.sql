-- O CMS verifica o papel Firebase admin e escreve por meio do serviço no servidor.
-- As contas de alunos conservam leitura das lâminas publicadas.
DROP POLICY IF EXISTS "Escrita administrativa em disciplinas" ON public.disciplinas;
DROP POLICY IF EXISTS "Escrita administrativa em tópicos" ON public.topicos;
DROP POLICY IF EXISTS "Escrita administrativa em lâminas" ON public.laminas;
DROP POLICY IF EXISTS "Escrita administrativa em pinos" ON public.pinos;
DROP POLICY IF EXISTS "Upload administrativo de azulejos DZI" ON storage.objects;
DROP POLICY IF EXISTS "Acesso seguro a azulejos DZI para usuários autorizados" ON storage.objects;
DROP POLICY IF EXISTS "Leitura de auditoria restrita a administradores" ON public.laminas_access_audit;
ALTER POLICY "Leitura pública de lâminas ativas" ON public.laminas USING (status = 'ativa');
ALTER POLICY "Leitura pública de pinos" ON public.pinos USING (
  EXISTS (SELECT 1 FROM public.laminas l WHERE l.id = lamina_id AND l.status = 'ativa')
);
