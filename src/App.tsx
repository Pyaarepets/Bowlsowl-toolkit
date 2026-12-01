import { Icon, Logo } from './components/Icon';
import { useRoute } from './lib/route';
import { useData } from './lib/useData';
import Dashboard from './pages/Dashboard';
import Ingredients from './pages/Ingredients';
import IngredientDetail from './pages/IngredientDetail';
import Recipes from './pages/Recipes';
import RecipeEditor from './pages/RecipeEditor';
import RecipeDetail from './pages/RecipeDetail';
import Reports from './pages/Reports';
import SettingsPage from './pages/Settings';
import { UpdateBanner } from './components/PwaPrompts';

const NAV = [
  ['dashboard', 'Dashboard'],
  ['ingredients', 'Ingredients'],
  ['recipes', 'Recipes'],
  ['reports', 'Reports'],
  ['settings', 'Settings'],
] as const;

export default function App() {
  const route = useRoute();
  const data = useData();
  const [section, id, action] = route;

  let page;
  if (data.loading) page = <div className="empty">Loading your kitchen…</div>;
  else if (section === 'ingredients' && id) page = <IngredientDetail id={id} data={data} />;
  else if (section === 'ingredients') page = <Ingredients data={data} />;
  else if (section === 'recipes' && id === 'new') page = <RecipeEditor data={data} />;
  else if (section === 'recipes' && id && action === 'edit') page = <RecipeEditor id={id} data={data} />;
  else if (section === 'recipes' && id) page = <RecipeDetail id={id} data={data} />;
  else if (section === 'recipes') page = <Recipes data={data} />;
  else if (section === 'reports') page = <Reports data={data} />;
  else if (section === 'settings') page = <SettingsPage data={data} />;
  else page = <Dashboard data={data} />;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/dashboard">
            <Logo />
            <div>
              <div className="brand-name">BowlSoul</div>
              <div className="brand-tag">Healthy Bites, Happy Souls.</div>
            </div>
          </a>
          <nav className="nav" aria-label="Main">
            {NAV.map(([key, label]) => (
              <a key={key} href={'#/' + key} className={section === key || (!NAV.some((n) => n[0] === section) && key === 'dashboard') ? 'active' : ''}>
                <Icon name={key} size={20} />
                <span>{label}</span>
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main>{page}</main>
      <UpdateBanner />
    </>
  );
}
