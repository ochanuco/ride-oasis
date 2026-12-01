-- 真偽値は 0/1 で持ち、取得元に値がない店舗は NULL のままにする。hours は [{day, open, close}] の JSON 配列で持つ
ALTER TABLE supply_points ADD COLUMN open_24h INTEGER;
ALTER TABLE supply_points ADD COLUMN hours TEXT;
ALTER TABLE supply_points ADD COLUMN hours_note TEXT;
ALTER TABLE supply_points ADD COLUMN closure_note TEXT;
ALTER TABLE supply_points ADD COLUMN parking INTEGER;
ALTER TABLE supply_points ADD COLUMN accessible_toilet INTEGER;
ALTER TABLE supply_points ADD COLUMN atm INTEGER;
ALTER TABLE supply_points ADD COLUMN eat_in INTEGER;

-- provided が 0 の属性は、そのチェーンの取得元にない。API はその属性のキーを返さない
CREATE TABLE chain_attributes (
	chain TEXT NOT NULL,
	attribute TEXT NOT NULL,
	provided INTEGER NOT NULL,
	PRIMARY KEY (chain, attribute)
);
