import { useState } from 'react';
import type { AppData } from '../lib/useData';
import { findSampleData, removeSampleData } from '../db/sample';
import { Icon } from './Icon';

/** "Remove sample data" – banner on the dashboard, plain button in Settings. */
export function RemoveSampleData({ data, banner }: { data: AppData; banner?: boolean }) {
  const [msg, setMsg] = useState('');
  const found = findSampleData(data.ingredients, data.recipes);
  const n = found.ingredients.length + found.recipes.length;
  if (!n && !msg) return null;

  const run = async () => {
    const list = `${found.recipes.length} sample recipe${found.recipes.length === 1 ? '' : 's'} and ${found.ingredients.length} sample ingredient${found.ingredients.length === 1 ? '' : 's'} (with their purchases)`;
    if (!confirm(`Remove ${list}?\n\nYour own ingredients and recipes are not touched.`)) return;
    const r = await removeSampleData();
    const text =
      `Removed ${r.recipes} recipe${r.recipes === 1 ? '' : 's'} and ${r.ingredients} ingredient${r.ingredients === 1 ? '' : 's'}.` +
      (r.kept.length ? ` Kept ${r.kept.join(', ')} because your own recipes use ${r.kept.length === 1 ? 'it' : 'them'}.` : '');
    alert(text); // the dashboard may switch to its empty welcome screen, so confirm with a pop-up too
    setMsg(
      `Removed ${r.recipes} recipe${r.recipes === 1 ? '' : 's'} and ${r.ingredients} ingredient${r.ingredients === 1 ? '' : 's'}.` +
        (r.kept.length ? ` Kept ${r.kept.join(', ')} because your own recipes use ${r.kept.length === 1 ? 'it' : 'them'}.` : ''),
    );
  };

  if (msg) return <div className="alert info">✓ {msg}</div>;
  const button = <button className="btn sm danger" onClick={run}><Icon name="trash" size={15} /> Remove sample data</button>;
  if (!banner) return button;
  return (
    <div className="alert info" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <span>You're looking at <b>sample data</b> ({found.recipes.length} recipes, {found.ingredients.length} ingredients). Remove it when you're ready to use your own.</span>
      {button}
    </div>
  );
}
