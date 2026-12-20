# Ligar o "Sinalizar chegada" (Firebase)

Sem isso o app funciona normalmente; só o bloco "Sinal de chegada" fica escondido.
Tudo abaixo cabe no plano gratuito do Firebase (Spark), sem cartão. Os nomes dos menus podem mudar um pouco.

## 1. Criar o projeto
1. Entre em <https://console.firebase.google.com> com a sua conta Google.
2. **Criar projeto** → nome `rotas-mr` → pode desligar o Google Analytics → Criar.

## 2. Login anônimo
**Criação → Authentication → Vamos começar → Método de login → Anônimo → Ativar → Salvar.**
(Cada celular vira um usuário sem nome. Ninguém precisa criar conta.)

## 3. Banco de dados
1. **Criação → Firestore Database → Criar banco de dados**.
2. Local: `southamerica-east1 (São Paulo)`.
3. Modo de **produção**.
4. Na aba **Regras**, apague tudo, cole o conteúdo do arquivo [`firestore.rules`](../firestore.rules) e toque em **Publicar**.

## 4. Pegar a configuração do app web
1. **Configurações do projeto (engrenagem) → Geral → Seus apps → ícone `</>` (Web)**.
2. Apelido: `Vai e Volta` → Registrar app (não precisa do Hosting).
3. Copie o bloco `const firebaseConfig = { ... }`.
4. Mande esse bloco para quem cuida do código, ou cole em `src/firebase-config.js`
   no lugar de `null` (veja o exemplo no próprio arquivo) e faça o commit na `main`.

Esses valores **não são senha**: vão dentro de qualquer app web do Firebase.
Quem protege os dados são as regras do passo 3.

## 5. Virar administrador (gerar códigos de acesso e ver erros reportados)
1. Instale o app. Na tela do código aparece **ID deste aparelho**: toque para copiar.
2. Firestore Database → **Dados** → **+ Iniciar coleção** → ID da coleção `admins`.
3. ID do documento: o ID do aparelho. Campo `nome` (string) com o seu nome. Salvar.
4. No app, toque em **Já sou administrador**. No **Perfil** aparece **Administração**: comunicados, rotas, feriados, pessoas e códigos, chat, problemas reportados e funções do app.
5. Para ter mais de um administrador, use **Administração → Pessoas e acessos → Tornar administrador** com o ID do aparelho da pessoa (ela vê em **Perfil → Sobre**). Isso precisa das regras desta versão publicadas (passo 3).

Se reinstalar o app ou apagar os dados dele, o ID muda: repita o passo 3 com o ID novo.

## 6. (Opcional) Apagar sinais velhos sozinho
Cada sinal tem o campo `expira` (2 dias depois). No Firestore, **TTL → Criar política**:
grupo de coleções `sinais`, campo `expira`. Se o Firebase pedir para ativar faturamento, pule este passo:
sem ele os sinais só ficam guardados (é pouco espaço) e o app continua mostrando apenas os de hoje.

## 7. Notificação com o app fechado (push) — aviso de versão nova
O Firebase Cloud Messaging é gratuito (plano Spark). O GitHub manda o aviso sozinho quando publica uma versão.

1. **Android:** o app Android já está registrado (20/12/2026, apelido "Vai e Volta (Android)", pacote `io.github.andreyerick315.rotasmr`).
   Falta baixar o `google-services.json` (Configurações do projeto → Seus apps → Vai e Volta (Android)) e colocar em `android/app/google-services.json` (não é senha; pode ir para o GitHub).
   Sem esse arquivo o push fica desligado no Android (o resto do app funciona normal).
2. **iPhone (versão web):** feito em 20/12/2026: par de chaves gerado em **Cloud Messaging → Certificados push da Web** e a **chave pública** já está em `src/push-config.js`. No iPhone só funciona com o app adicionado à Tela de Início
   (iOS 16.4 ou mais novo) e depois que a pessoa toca em Ajustes → **Receber avisos com o app fechado**.
3. **Regras:** publicadas em 20/12/2026 (têm as coleções `push` e `esperas` e o cadastro de administradores pelo app).

## 8. Segredo FCM_CHAVE no GitHub (quem manda o aviso)
Configurações do projeto → **Contas de serviço → Gerar nova chave privada** (baixa um .json).
No GitHub: repositório → **Settings → Secrets and variables → Actions → New repository secret**,
nome `FCM_CHAVE`, valor = todo o conteúdo do .json. **Essa chave é senha:** não mande por chat nem coloque no código.
Sem o segredo, a versão é publicada normalmente, só sem a notificação.

## Se aparecer "Não consegui falar com o servidor dos sinais"
- Confira se o login **Anônimo** está ativado (passo 2) e se as regras foram publicadas (passo 3).
- Se o Firestore pedir um **índice** (`sinais`: `dia` + `chave`), o erro traz um link que cria o índice com um toque.

## O que fica guardado
- `convites/{código}`: códigos de acesso (livre/usado, por quem e quando).
- `acessos/{id}`: aparelhos liberados. Apagar um tira o acesso.
- `registros/{id}`: horários do botão "Chegou!" (ônibus, ponto, dia, minuto).
- `erros/{id}`: erros reportados (texto, ônibus, versão, modelo do celular, erros técnicos). Só o administrador lê.
- `aoVivo/{id}`: última posição de quem tocou em "Estou no ônibus" e aceitou compartilhar (some quando para).
- `rotas/patch` e `rotas/anterior`: edições de rotas, pontos, feriados e destino publicadas pelo administrador (e a versão anterior, para desfazer).
- `rotas/avisos`: comunicados do administrador (título, texto, tipo, para quem e até quando).
- `rotas/config`: funções ligadas ou desligadas e textos do app (aviso de responsabilidade, Sobre, WhatsApp do administrador).
- `admins/{id}`: aparelhos administradores. Pelo app, um administrador cria e tira os outros, menos a si mesmo.
- `trajetos/{id}`: caminho de quem compartilhou a localização até o fim da viagem (sem nome). Só o administrador lê.
- `colaboradores/{id}`: só a lista de ônibus que aquele celular marcou "Vou pegar". Sem nome.
- `sinais/{id}`: ônibus, dia, ponto, posição arredondada (~1 m), horário e o nome que a pessoa
  escreveu em Ajustes (vazio = "um colega"). Qualquer pessoa com o app consegue ler os sinais.

## Limite atual
Os sinais chegam enquanto o Vai e Volta está aberto ou em segundo plano.
Com o app fechado, não chegam: isso exige notificação push (próxima etapa).
