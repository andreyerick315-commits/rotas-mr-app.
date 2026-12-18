// Notificação com o app fechado (push), versão web (iPhone).
// Firebase > Configurações do projeto > Cloud Messaging > Certificados push da Web > "Gerar par de chaves":
// cole aqui a CHAVE PÚBLICA (ela não é senha). Vazio = push desligado na versão web.
// No Android o push liga sozinho quando o arquivo android/app/google-services.json existe.
export const VAPID_PUBLICA = '';
