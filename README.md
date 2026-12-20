# Vai e Volta

App Android (e versão web para iPhone) com os horários e os pontos do ônibus de trabalho, com aviso antes de ele passar.

- **Início:** o seu próximo ônibus em destaque (quanto falta, em qual ponto e a que horas), escolhido pelo GPS, pela Minha parada ou pela Minha casa e pelo seu turno. Embaixo, os outros horários.
- **Mapa:** o ônibus escolhido, o seu ponto, o destino e o caminho real aprovado. Avisar, salvar, ir a pé, WhatsApp, Google Maps, "Vou pegar", chat, "Estou no ônibus", "Chegou!" e "Sinalizar".
- **Avisos:** comunicados do administrador e os lembretes marcados (aviso antes de o ônibus passar; padrão: 20 min).
- **Perfil:** meus ônibus (com "avisar todo dia"), turno com as 2 folgas, Minha casa, Minha parada, ajustes de aviso e som, distância, acessibilidade (aviso sem som: vibrar e piscar), ajuda e Sobre.
- **Código de acesso:** o app só abre com um código de uso único, gerado pelo administrador.
- **Administração** (só para administradores, no Perfil):
  - visão geral com o que está pendente;
  - comunicados para todos, para quem vai, para quem volta ou para um ônibus, com prazo;
  - ônibus, pontos, feriados, destino, trajetos reais e esperas (tudo num rascunho que só vale ao publicar, com desfazer);
  - códigos, aparelhos liberados, administradores e bloqueados no chat;
  - chat de hoje (apagar mensagens, bloquear);
  - problemas reportados;
  - funções que podem ser desligadas e textos do app (aviso de responsabilidade, Sobre, WhatsApp do administrador).

Os recursos em grupo usam o Firebase: [docs/FIREBASE.md](docs/FIREBASE.md).
As rotas, os pontos e os horários são os informados pela empresa de transporte; a hora em cada ponto é estimada.

## iPhone (versão web)
Abra **https://andreyerick315-commits.github.io/rotas-mr-app./** no Safari e toque em **Compartilhar → Adicionar à Tela de Início**.
Limites no iPhone: o aviso só aparece com o app aberto, o "Estou no ônibus" só compartilha com a tela ligada e não dá para escolher o som.
(Publicada pelo workflow `pages.yml`; no GitHub, Settings → Pages → Source precisa estar em **GitHub Actions**.)

Criado por **Andrey Erick**.

## Baixar

[Baixar o VaiEVolta.apk](https://github.com/andreyerick315-commits/rotas-mr-app./releases/latest/download/VaiEVolta.apk) — no Android, permita "instalar apps desta fonte" quando o celular pedir.
Cada versão também sai com o nome antigo (`RotasMr.apk`), para quem tem uma versão antiga conseguir atualizar pelo app.

## Horários

Os horários, pontos e feriados ficam em [`data/rotas.json`](data/rotas.json). O app baixa esse arquivo sozinho quando tem internet; mudar só ele **não** exige instalar o app de novo.
O administrador também muda ônibus, pontos, feriados e destino pelo app (Administração → Rotas, pontos e feriados), sem mexer neste arquivo.

## Como é montado

O GitHub Actions monta o APK a cada mudança no código (`.github/workflows/apk.yml`) e publica em *Releases*. Ramos `novidades-*` montam um APK só de teste (fica nos artefatos da execução).
O APK é assinado com uma chave de teste guardada no repositório (`android/app/rotasmr-teste.keystore`), para as atualizações instalarem por cima. Ela não serve para publicar na Play Store.
Os nomes internos (pacote `io.github.andreyerick315.rotasmr`, projeto Firebase `rotas-mr`, este endereço) continuam os mesmos para não quebrar quem já instalou.

Mapa: [OpenFreeMap](https://openfreemap.org) · © OpenMapTiles · dados © colaboradores do OpenStreetMap.
Letra: [Barlow](https://github.com/jpt/barlow) (SIL Open Font License, em `src/fonts/OFL.txt`).
