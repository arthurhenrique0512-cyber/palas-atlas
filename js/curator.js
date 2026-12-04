export async function requireCuratorSession(user) {
  if (!user || user.isAnonymous) throw new Error('Entre com uma conta de curadoria.');
  const token = await user.getIdTokenResult();
  if (token.claims.admin !== true) throw new Error('Conta sem permissão de curadoria.');
  const response = await fetch('/api/sync-supabase', {
    method: 'GET', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token.token }
  });
  if (!response.ok || (await response.json()).curator !== true) {
    throw new Error('A conta não foi autorizada pelo serviço de curadoria.');
  }
}

export async function isCurator(user) {
  try {
    await requireCuratorSession(user);
    return true;
  } catch {
    return false;
  }
}
