// Сигнальний сервер потрібен лише щоб телефони знайшли один одного.
// Порожні опції = безкоштовний публічний сервер PeerJS (0.peerjs.com).
// Свій сервер: { host: 'example.com', port: 443, path: '/', secure: true }
export const PEER_OPTIONS = {};

// Префікс, щоб коди кімнат не перетинались з чужими застосунками на тому ж сервері.
export const PREFIX = 'bunnybrin-crocodile-';
