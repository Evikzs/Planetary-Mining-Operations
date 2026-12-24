import { describe, expect, it } from 'vitest';
import { CODEX } from '../../src/data/codex';
import { codexFacts } from '../../src/ui/tabs/codexFacts';

describe('codex facts', () => {
  it('a good lists its price, who makes it and who uses it', () => {
    expect(codexFacts('good.steel')).toEqual([
      { label: 'Base price', value: 'LM 400.00/t' },
      { label: 'Made by', value: 'Smelter' },
      // An arcology takes steel.
      { label: 'Used by', value: 'Assembly works, Construction' },
    ]);
    expect(codexFacts('good.oxygen')).toContainEqual({
      label: 'Used by',
      value: 'Residents',
    });
    expect(codexFacts('good.electronics')).toContainEqual({
      label: 'Made by',
      value: 'Bought on the market',
    });
  });

  it('a building lists its cost, crew, power and work', () => {
    expect(codexFacts('building.mine')).toEqual([
      { label: 'Cost', value: 'LM 6,000.00, 20 t Prefab structures, 2 t Machinery' },
      { label: 'Jobs per shift', value: '6 miners, 1 technician' },
      { label: 'Power', value: '−250 kW' },
      { label: 'Extracts', value: 'Ilmenite, Anorthite, KREEP ore' },
    ]);
    expect(codexFacts('building.solarArray')).toContainEqual({ label: 'Power', value: '+400 kW' });
    expect(codexFacts('building.smelter')).toContainEqual({
      label: 'Recipes',
      value: 'Steel, Titanium alloy, Aluminium, Glass, Sintered concrete',
    });
  });

  it('mechanics show their numbers from the data, not from the text', () => {
    expect(codexFacts('mech.auctions')).toEqual([
      { label: 'Listing fee', value: 'LM 2,000.00' },
      { label: 'Reserve', value: 'LM 30,000.00' },
      { label: 'Runs for', value: '3 h' },
    ]);
    expect(codexFacts('concept.interest')).toEqual([
      {
        label: 'Rate a month',
        value: 'AAA 2.2%, AA 2.4%, A 2.7%, BBB 3.2%, BB 4%, B 5.5%, CCC 8%',
      },
    ]);
    const bodies = Object.values(CODEX)
      .map((e) => e.body)
      .join(' ');
    expect(bodies).not.toMatch(/LM 2,000|LM 30,000|2\.7%|5\.5%/);
  });

  it('other entries have no data table', () => {
    expect(codexFacts('mech.sections')).toEqual([]);
  });
});
