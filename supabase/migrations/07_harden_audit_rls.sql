-- ============================================================================
-- PALAS ATLAS — MIGRAÇÃO 07: FECHAMENTO DE INSERT ANÔNIMO EM AUDITORIA FORENSE
-- ============================================================================
-- Complementa 05_curadoria.sql revogando a política legada de INSERT público
-- em public.laminas_access_audit (criada em 04_secure_laminas_storage.sql).
-- Gravações e consultas forenses permanecem exclusivas ao papel service_role.

DROP POLICY IF EXISTS "Inserção de auditoria via sistema" ON public.laminas_access_audit;
DROP POLICY IF EXISTS "Leitura de auditoria restrita a administradores" ON public.laminas_access_audit;

REVOKE ALL ON TABLE public.laminas_access_audit FROM anon, authenticated;
