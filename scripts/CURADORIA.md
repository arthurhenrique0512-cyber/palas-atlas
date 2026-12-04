# Curadoria e publicação do Palas Atlas

O painel e as funções exigem a permissão booleana `admin` do Firebase Authentication e a autorização em `curadoria/politica` no Firestore. Quem administra o projeto atribui a claim pelo UID com o Firebase Admin SDK, preservando as demais permissões da conta. O editor deve entrar novamente para receber o novo token.

Antes de uma implantação, crie o documento `curadoria/politica` no console administrativo. Se o site usa `ADMIN_ALLOWED_EMAILS`, copie a lista existente para o campo `emails` (array de strings em minúsculas, sem espaços) e defina `modo` como `emails`. A lista no Firestore passa a valer também nas funções Netlify. Para instalações que autorizam todos os titulares da claim, defina explicitamente `modo` como `claim`. A ausência da política bloqueia a curadoria. Apenas o ambiente administrativo pode alterá-la.

## Colocar a versão em produção

1. Identifique os curadores e conceda a permissão no projeto Firebase correto. Verifique o login de um curador antes da troca do painel.
2. Aplique as migrações SQL 05 e 06 depois das quatro anteriores. A 05 reserva a escrita do acervo ao serviço do servidor. A 06 instala a operação transacional que recebe a lâmina, seus pinos e a revisão.
3. Prepare os índices de `firestore.indexes.json` para as consultas por arquivo e status. Quando estiverem prontos, atualize as regras do Firestore, as funções Netlify e o site na mesma janela. Peça aos editores que recarreguem o painel. As regras exigem que a alteração de cada lâmina e a pendência sejam gravadas juntas.
4. No ambiente de homologação, publique um rascunho, confira **Salvo por completo**, altere o status e exclua o rascunho. Verifique os dois bancos.

Uma falha do segundo banco mantém a revisão em `sincronizacaoLaminas` no Firestore. Um painel de curador aberto processa as pendências e oferece **Tentar novamente** em caso de erro. Ao reabrir o painel, qualquer curador autorizado pode retomá-las. Após uma restauração, uma revisão mais antiga ou de conteúdo divergente permanece pendente. Compare os bancos e reconcilie a revisão e o conteúdo antes de repetir. **Salvo por completo** exige confirmação da mesma revisão e conteúdo.

## Testes locais

Execute `npm ci`, `npx playwright install chromium` e `npm test`. A bancada usa o simulador e um perfil de navegador temporário. Os testes SQL aplicam as migrações em PostgreSQL local em memória. Nenhum teste dessa suíte requer contas reais.

Para incluir o teste das regras, inicie o emulador do Firestore na raiz do repositório com `firebase emulators:start --only firestore --project demo-palas-regressoes`. Em outro PowerShell, defina `$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'` (ajuste a porta para a indicada pelo emulador) e execute `npm test`. Sem essa variável, a suíte assinala o teste de regras como ignorado.
