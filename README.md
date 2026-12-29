<p align="center">
  <img src="docs/assets/banner.svg" width="900" alt="tetsu">
</p>

<p align="center">
  <strong>Рабочее пространство для команды на своём сервере</strong><br>
  Документы Markdown, канбан и чат в одном окне.
</p>

<p align="center">
  <a href="https://github.com/cryals/tetsu/actions/workflows/checks.yml"><img alt="Проверки" src="https://img.shields.io/github/actions/workflow/status/cryals/tetsu/checks.yml?branch=main&amp;label=CI&amp;style=flat-square&amp;labelColor=1e232f"></a>
  <a href="https://cryals.github.io/tetsu/"><img src="https://img.shields.io/badge/DOCS-MkDocs-465178?style=flat-square&amp;labelColor=1e232f" alt="MkDocs"></a>
  <img src="https://img.shields.io/badge/NODE-24-367a44?style=flat-square&amp;labelColor=1e232f" alt="Node.js 24">
  <img src="https://img.shields.io/badge/MySQL-8.4-386073?style=flat-square&amp;labelColor=1e232f" alt="MySQL 8.4">
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-Proprietary-a88b5e?style=flat-square&amp;labelColor=1e232f" alt="Proprietary"></a>
</p>

<p align="center">
  <a href="https://cryals.github.io/tetsu/">Документация</a> ·
  <a href="https://cryals.github.io/tetsu/deployment/">Установка</a> ·
  <a href="https://cryals.github.io/tetsu/api/">HTTP API</a> ·
  <a href="https://cryals.github.io/tetsu/skills/">Навыки для ИИ</a>
</p>

---

**tetsu** помогает вести несколько проектов одной командой. На доске видно, на каком этапе находится задача. В «Моих задачах» можно выбрать проект или собрать все назначения в одной таблице. При смене представления поиск и фильтры сохраняются.

## Возможности

| Раздел | Что можно сделать |
| --- | --- |
| Пространства | Разложить доски и документы по папкам, открыть их во вкладках и обсудить работу в чате |
| Документы | Редактировать Markdown одновременно с коллегами, видеть курсоры и обсуждать фрагменты текста |
| Доска | Настроить колонки, перенести карточку мышью, отфильтровать задачи по сроку, тегу или исполнителю |
| Карточка | Добавить нескольких исполнителей, написать описание в Markdown, вставить картинку по ссылке и обсудить изменения |
| Участники | Создать аккаунт по логину, выдать временный пароль и настроить общие права. Пригласить в пространство, папку или отдельный файл |
| Журнал | Найти правку по автору, сравнить версии и отменить операцию вместе со связанными изменениями |
| Интеграции | Выпустить личный API-ключ, автоматизировать доску из скрипта или подключить [навыки агента](skills/) |

## Быстрый запуск

Для запуска нужна Node.js 24 и [разрешение на использование](LICENSE). Демо использует отдельное хранилище SQLite и включённый автоматический вход администратора. Оно доступно только на локальном компьютере.

```bash
git clone https://github.com/cryals/tetsu.git
cd tetsu
npm ci
npm run build
npm run demo
```

Откройте [127.0.0.1:3000](http://127.0.0.1:3000). Не публикуйте демо через прокси.

## Сервер

[Инструкция для Docker Compose, Caddy и Nginx](docs/deployment.md) описывает создание паролей, первый вход и резервное копирование. Приложение рассчитано на один экземпляр. Перед ответом клиенту оно сохраняет изменения в SQLite. Каждые две секунды отправляет в MySQL последние версии изменённых объектов пакетами до 100 записей.

## Документация и разработка

```bash
npm test
npm run check
python -m pip install -r requirements-docs.txt
npm run docs:serve
```

Исходники документации хранятся в [docs](docs/). GitHub Actions проверяет сборку MkDocs и публикует изменения из main на [GitHub Pages](https://cryals.github.io/tetsu/). Сайт приложения обслуживает публичные страницы `/privacy` и `/terms`.

## Лицензия

© 2026 AL-S · [LicenseRef-Proprietary](LICENSE). Для развёртывания, копирования, модификации и распространения требуется письменное разрешение. Связь с автором - [als@stopco.ru](mailto:als@stopco.ru).

Интерфейс использует [Space Web Kit](https://cryals.github.io/space-web-kit/) с локальными изменениями на базе [999c459](https://github.com/cryals/space-web-kit/commit/999c45910fb98381a19360d04666d2ecb1446fd3). [Лицензия MIT](kit/LICENSE). Сторонние зависимости сохраняют собственные лицензии.
