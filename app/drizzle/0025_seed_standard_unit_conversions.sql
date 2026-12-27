-- Item 3.20: brings every business created before this migration up to
-- the same state a brand-new one gets for free (src/business/service.ts,
-- src/catalog/unit-conversion-entities.ts, src/blocks/unit-conversion.ts).
-- Idempotent — safe to run against a database that already has some of
-- this (a test fixture, a hand-entered conversion): every insert either
-- has its own ON CONFLICT DO NOTHING or is already scoped with
-- NOT EXISTS/WHERE NOT IN.

-- 1. The standard unit conversions (g, kg, lb, oz; ml, l, fl_oz, cup, qt,
-- gal; each, dozen — one hub unit per category, same factors as
-- src/blocks/unit-conversion.ts's STANDARD_UNIT_CONVERSIONS).
INSERT INTO catalog_unit_conversions (tenant_id, from_unit, to_unit, factor, description_en, description_zh)
SELECT b.id, v.from_unit, v.to_unit, v.factor::numeric, v.description_en, v.description_zh
FROM businesses b
CROSS JOIN (VALUES
  ('kg', 'g', '1000', 'kilogram to gram', '千克换算为克'),
  ('lb', 'g', '453.59237', 'pound to gram', '磅换算为克'),
  ('oz', 'g', '28.349523125', 'ounce to gram', '盎司换算为克'),
  ('l', 'ml', '1000', 'liter to milliliter', '升换算为毫升'),
  ('fl_oz', 'ml', '29.5735295625', 'fluid ounce to milliliter', '液量盎司换算为毫升'),
  ('cup', 'ml', '236.5882365', 'cup to milliliter', '杯换算为毫升'),
  ('qt', 'ml', '946.352946', 'quart to milliliter', '夸脱换算为毫升'),
  ('gal', 'ml', '3785.411784', 'gallon to milliliter', '加仑换算为毫升'),
  ('dozen', 'each', '12', 'dozen to each', '打换算为个')
) AS v(from_unit, to_unit, factor, description_en, description_zh)
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- 2. The `unit_conversion` catalog entity type, for every business that
-- doesn't already have it registered.
WITH new_unit_conversion_types AS (
  INSERT INTO catalog_entity_types (tenant_id, key, name_zh, name_en)
  SELECT b.id, 'unit_conversion', '单位换算', 'unit conversion'
  FROM businesses b
  WHERE NOT EXISTS (
    SELECT 1 FROM catalog_entity_types e WHERE e.tenant_id = b.id AND e.key = 'unit_conversion'
  )
  RETURNING id, tenant_id
)
INSERT INTO catalog_fields (tenant_id, entity_type_id, key, type, required, risk_tier, ref_entity_type_key, name_zh, name_en)
SELECT n.tenant_id, n.id, f.key, f.type, f.required, f.risk_tier, f.ref_entity_type_key, f.name_zh, f.name_en
FROM new_unit_conversion_types n
CROSS JOIN (VALUES
  ('from_unit', 'string', true, 'auto', NULL, '源单位', 'from unit'),
  ('to_unit', 'string', true, 'auto', NULL, '目标单位', 'to unit'),
  ('factor', 'number', true, 'confirm', NULL, '换算系数', 'factor'),
  ('ingredient_id', 'ref', false, 'auto', 'ingredient', '原料', 'ingredient (leave blank for a universal conversion)')
) AS f(key, type, required, risk_tier, ref_entity_type_key, name_zh, name_en);
--> statement-breakpoint

-- 3. The `yield_ratio` catalog entity type, same treatment.
WITH new_yield_ratio_types AS (
  INSERT INTO catalog_entity_types (tenant_id, key, name_zh, name_en)
  SELECT b.id, 'yield_ratio', '出成率', 'yield ratio'
  FROM businesses b
  WHERE NOT EXISTS (
    SELECT 1 FROM catalog_entity_types e WHERE e.tenant_id = b.id AND e.key = 'yield_ratio'
  )
  RETURNING id, tenant_id
)
INSERT INTO catalog_fields (tenant_id, entity_type_id, key, type, required, risk_tier, ref_entity_type_key, name_zh, name_en)
SELECT n.tenant_id, n.id, f.key, f.type, f.required, f.risk_tier, f.ref_entity_type_key, f.name_zh, f.name_en
FROM new_yield_ratio_types n
CROSS JOIN (VALUES
  ('ingredient_id', 'ref', true, 'auto', 'ingredient', '原料', 'ingredient'),
  ('ratio', 'number', true, 'confirm', NULL, '出成率（可用/原料，0-1）', 'ratio (usable / raw, 0-1)')
) AS f(key, type, required, risk_tier, ref_entity_type_key, name_zh, name_en);
