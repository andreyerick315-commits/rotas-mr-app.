# Rotas Mr

App Android (não oficial) para consultar os ônibus da MR Transportes até a BRF (MBRF), em Vitória de Santo Antão.

- **Início:** pelo GPS, mostra os ônibus que passam perto de você, o ponto para pegar (ou descer, na volta) e a hora estimada.
- **Mapa:** a rota do ônibus escolhido, o seu ponto e a BRF.
- **Lembretes:** aviso no celular antes de o ônibus passar (padrão: 20 min).
- **Favoritos:** seus ônibus de sempre, Minha casa e Meu turno.

## Baixar

[Baixar o RotasMr.apk](https://github.com/andreyerick315-commits/rotas-mr-app./releases/latest/download/RotasMr.apk) — no Android, permita "instalar apps desta fonte" quando o celular pedir.

## Horários

Os horários, pontos e feriados ficam em [`data/rotas.json`](data/rotas.json). O app baixa esse arquivo sozinho quando tem internet; mudar só ele **não** exige instalar o app de novo.

## Como é montado

O GitHub Actions monta o APK a cada mudança no código (`.github/workflows/apk.yml`) e publica em *Releases*.
O APK é assinado com uma chave de teste guardada no repositório (`android/app/rotasmr-teste.keystore`), para as atualizações instalarem por cima. Ela não serve para publicar na Play Store.

Mapa: [OpenFreeMap](https://openfreemap.org) · © OpenMapTiles · dados © colaboradores do OpenStreetMap.
