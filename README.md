# Crownville

[Русская версия](README.ru.md)

Crownville is a browser/Telegram strategy game: economy, bank, battles, markets, NFT artifacts and an event system. Wiki is kept in 12 languages. This repository holds the production server, the web client and the Basilisk landing mini-game 'Basilisk Eggs'.

## Stack

Node.js, PostgreSQL, Docker, Express

## Run

```bash
cd prod/admin
npm install
cp .env.example .env   # fill in your own values
npm start
```

Docker: `docker compose up -d --build` (see the compose file; provide your own `.env`).

The repository does not contain any secrets, player data, databases or logs. Every runtime secret is read from environment variables (see `.env.example`).

## Links

- Game: https://crownville.online
- Wiki: https://wiki.crownville.online

## Status

This is a snapshot of a live production game. Changes made by the game's autopilot and developers are synchronized here once a day as real code changes.

## License

All rights reserved (see `LICENSE`).
