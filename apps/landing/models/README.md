# 3D-модели лендинга

`build.py` собирает в Blender все модели неба и предметов дня: три облака, луну, сердце, звезду, чашку (08:00), тарелку (11:30), хлопушку (15:00), бумажный самолётик (19:00) и телескоп (03:00). Ручной работы в Blender нет: поправил числа в скрипте — пересобрал.

Готовый файл лежит в `public/models/day.glb` (≈240 КБ) и хранится в git: на Vercel Blender не нужен.

## Пересборка

Нужен Python 3.13 и Blender как модуль (`pip install bpy==5.3.1`), ставить в отдельное окружение, не в проект.

```bash
python models/build.py /tmp/day-raw.glb /tmp/preview
```

```bash
npx @gltf-transform/cli dedup /tmp/day-raw.glb /tmp/day-1.glb
```

```bash
npx @gltf-transform/cli meshopt /tmp/day-1.glb public/models/day.glb --level medium
```

Второй аргумент `build.py` (папка) необязателен: туда кладутся картинки-превью каждой модели.

Сжимать только так (`dedup` + `meshopt`): команда `optimize` склеивает сетки и стирает имена, а сцена (`src/scripts/sky3d.ts`) находит модели и их подвижные части по именам (`cup`, `steam1…3`, `clap_arm` и т. д.).
