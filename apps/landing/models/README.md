# 3D-модели лендинга

`build.py` собирает в Blender всё объёмное на лендинге. Ручной работы в Blender нет: поправил числа в скрипте — пересобрал. Готовые файлы лежат в `public/models/` и хранятся в git: на Vercel Blender не нужен.

- **Предметы дня** (чашка, тарелка, хлопушка, самолётик, телескоп, сердца, звёзды) — картинки `*.webp` с прозрачным фоном. На странице это обычные `<img>` (`src/components/Obj.astro`): прокручиваются вместе с текстом и не дёргаются на телефоне.
- **Небо** (три облака и луна) — модели `sky.glb` (69 КБ) для живого неба `src/scripts/sky3d.ts`.

## Пересборка

Нужен Python 3.13 и Blender как модуль (`pip install bpy==5.3.1 pillow`), ставить в отдельное окружение, не в проект. Около минуты на все картинки.

```bash
python models/build.py /tmp/sky-raw.glb /tmp/stills
```

Перерисовать только часть картинок: добавить имена (`… /tmp/stills cup heart_a`). Наклон, свет и размер каждой — в таблице `SHOTS`.

```bash
python -c "from PIL import Image; import glob, os; [Image.open(f).save('public/models/' + os.path.basename(f)[:-4] + '.webp', 'WEBP', quality=88, alpha_quality=92, method=6) for f in glob.glob('/tmp/stills/*.png')]"
```

```bash
npx @gltf-transform/cli dedup /tmp/sky-raw.glb /tmp/sky-1.glb
```

```bash
npx @gltf-transform/cli meshopt /tmp/sky-1.glb public/models/sky.glb --level medium
```

Сжимать только так (`dedup` + `meshopt`): `optimize` стирает имена, а небо находит модели по именам (`moon`, `cloud_a…c`).
