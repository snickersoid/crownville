# Crownville

[English version](README.md)

Crownville - стратегия в браузере и Telegram: экономика, банк, битвы, рынки, NFT-артефакты и система событий. Вики ведётся на 12 языках. В репозитории боевой сервер, веб-клиент и мини-игра «Яйца Василиска».

## Стек

Node.js, PostgreSQL, Docker, Express

## Запуск

```bash
cd prod/admin
npm install
cp .env.example .env   # заполните своими значениями
npm start
```

Docker: `docker compose up -d --build` (see the compose file; provide your own `.env`).

В репозитории нет секретов, данных игроков, баз и логов. Все секреты читаются из переменных окружения (см. `.env.example`).

## Ссылки

- Game: https://crownville.online
- Wiki: https://wiki.crownville.online

## Статус

Это срез живой боевой игры. Изменения автопилота и разработчиков игры синхронизируются сюда раз в сутки настоящими изменениями кода.

## Лицензия

Все права защищены (см. `LICENSE`).
