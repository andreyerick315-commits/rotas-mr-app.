# Rotas Mr

App Android (não oficial) para consultar os ônibus da MR Transportes até a MBRF, em Vitória de Santo Antão.

- **Início:** pelo GPS, mostra os ônibus que passam perto de você, o ponto para pegar (ou descer, na volta) e a hora estimada.
- **Mapa:** a rota do ônibus escolhido, o seu ponto e a MBRF.
- **Lembretes:** aviso no celular antes de o ônibus passar (padrão: 20 min).
- **Favoritos:** seus ônibus de sempre, Minha casa, Minha parada e Meu turno (com os 2 dias de folga).
- **Minha parada:** marque no mapa o lugar onde você pega o ônibus, mesmo fora da lista de pontos. O app acha os ônibus que passam ali (até 300 m da rota) e estima a hora.
- **Som do aviso:** som de notificação, um toque de alarme do celular ou um áudio seu.
- **Sinalizar chegada:** quem está no ônibus avisa onde ele está; quem marcou "Vou pegar este ônibus" recebe. Precisa do Firebase configurado: [docs/FIREBASE.md](docs/FIREBASE.md).

- **Chegou!:** quem está no ponto marca a hora em que o ônibus chegou; o app mostra a mediana dos últimos 30 dias.
- **Reportar um erro:** em Ajustes ou no Mapa; o administrador vê a lista em Ajustes.
- **Código de acesso:** o app só abre com um código de uso único, gerado pelo administrador em Ajustes.

- **Estou no ônibus:** o ônibus fica fixo no topo (azul) e, se a pessoa aceitar, a localização dela é compartilhada até o fim da rota para os colegas verem o 🚌 ao vivo.
- **Chat do ônibus:** para quem marcou "Vou pegar"; as mensagens somem quando o ônibus chega.
- **Procurar atualização:** em Ajustes (e um aviso no Início quando sai versão nova).
- **Editar rotas (administrador):** mover/criar/renomear pontos, editar/criar/apagar ônibus e publicar para todos (com desfazer).
- **Trajeto real:** quem compartilha a localização ajuda a desenhar o caminho de verdade e os horários reais; o administrador aprova em Ajustes → Editar rotas → Trajetos.
- **Minha casa no mapa:** além de usar a localização atual.
- **Acessibilidade (pessoa surda):** aviso sem som com vibração forte, tela cheia piscando (Android: até com o celular bloqueado) e contagem regressiva. Ajustes → Acessibilidade.
- **O que há de novo:** depois de atualizar, o app mostra uma vez as novidades.
- **Estou aguardando no ponto:** quem espera manda a localização; se estiver a até 100 m do ponto mais perto, vira sugestão. O administrador confere no mapa (Editar rotas → Esperas) e move o ponto para todos.
- **Mapa sem linha reta:** a linha do ônibus só aparece com o caminho real aprovado (Editar rotas → Trajetos → Aprovar e publicar); quem embarcou no meio completa o caminho a partir do ponto em que entrou.
- **Aviso de versão nova:** janela ao abrir o app e notificação com o app fechado (precisa configurar: [docs/FIREBASE.md](docs/FIREBASE.md), passos 7 e 8).
- **Tutorial:** na primeira vez o app mostra o aviso de responsabilidade e ensina cada função (Ajustes → Ver o tutorial de novo).

As rotas, os pontos e os horários são os informados pela MR Transportes; a hora em cada ponto é estimada.

## iPhone (versão web)
Abra **https://andreyerick315-commits.github.io/rotas-mr-app./** no Safari e toque em **Compartilhar → Adicionar à Tela de Início**.
Limites no iPhone: o aviso só aparece com o app aberto, o "Estou no ônibus" só compartilha com a tela ligada e não dá para escolher o som.
(Publicada pelo workflow `pages.yml`; no GitHub, Settings → Pages → Source precisa estar em **GitHub Actions**.)

Criado por **Andrey Erick**.

## Baixar

[Baixar o RotasMr.apk](https://github.com/andreyerick315-commits/rotas-mr-app./releases/latest/download/RotasMr.apk) — no Android, permita "instalar apps desta fonte" quando o celular pedir.

## Horários

Os horários, pontos e feriados ficam em [`data/rotas.json`](data/rotas.json). O app baixa esse arquivo sozinho quando tem internet; mudar só ele **não** exige instalar o app de novo.

## Como é montado

O GitHub Actions monta o APK a cada mudança no código (`.github/workflows/apk.yml`) e publica em *Releases*.
O APK é assinado com uma chave de teste guardada no repositório (`android/app/rotasmr-teste.keystore`), para as atualizações instalarem por cima. Ela não serve para publicar na Play Store.

Mapa: [OpenFreeMap](https://openfreemap.org) · © OpenMapTiles · dados © colaboradores do OpenStreetMap.
