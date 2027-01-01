# Ігри для компанії

Ігри для вечора з друзями. Працюють на GitHub Pages: без сервера, реєстрації та збірки.

**Грати: https://bunnybrin.github.io/board-games/**

## Крокодил

Один створює кімнату, решта сканує QR-код або вводить номер із 4 цифр. Далі всі грають зі своїх телефонів: хтось малює або показує жестами, інші вгадують.

- Телефони з'єднані напряму через WebRTC. Телефон того, хто створив кімнату, веде гру, тож не закривай на ньому вкладку.
- Щоб телефони знайшли один одного, використовується безкоштовний публічний сервер [PeerJS](https://peerjs.com). Свій можна вказати в `crocodile/js/config.js`.
- Слова лежать у `crocodile/js/words.js`: дописуй свої через кому.

## Увімкнути GitHub Pages

Settings → Pages → Source: **Deploy from a branch** → `main`, папка `/ (root)` → Save.

## Розробка

```bash
npm start   # http://localhost:8080
npm test    # правила гри
```

| Файл | Що робить |
| --- | --- |
| `crocodile/js/game.js` | правила, очки, таймери (без DOM і мережі) |
| `crocodile/js/net.js` | кімната, перепід'єднання |
| `crocodile/js/board.js` | малювання |
| `crocodile/js/main.js` | екрани |

Сторонні бібліотеки в `crocodile/vendor`: PeerJS 1.5.5 (MIT), qrcode-generator (MIT). Шрифти Dela Gothic One та Nunito (SIL OFL).
