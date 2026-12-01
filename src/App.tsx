import { useEffect } from 'react';
import { Icon, Wordmark } from './components/Icon';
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
import Orders from './pages/Orders';
import Home from './pages/Home';
import CustomerMenu from './pages/customer/CustomerMenu';
import CustomerCart from './pages/customer/CustomerCart';
import CustomerOrder, { MyOrders } from './pages/customer/CustomerOrder';
import { UpdateBanner } from './components/PwaPrompts';
import { OwnerLock } from './components/OnlineOrdering';
import { attentionCount, useAutoPublishMenu, useOrderPolling, useOrdersState, useOwnerAccess } from './lib/ownerSync';

const NAV = [
  ['dashboard', 'Dashboard', 'dashboard'],
  ['orders', 'Orders', 'orders'],
  ['ingredients', 'Ingredients', 'ingredients'],
  ['recipes', 'Recipes', 'recipes'],
  ['reports', 'Reports', 'reports'],
  ['settings', 'Settings', 'settings'],
] as const;

/** Customer side: public menu, cart, pay, order status. No owner data is used here. */
function CustomerApp({ route }: { route: string[] }) {
  const [, page, id] = route;
  let view;
  if (page === 'cart') view = <CustomerCart />;
  else if (page === 'pay' && id) view = <CustomerOrder id={id} />;
  else if (page === 'my') view = <MyOrders />;
  else view = <CustomerMenu />;
  useEffect(() => {
    document.title = 'Bowl Sowl – Order';
  }, []);
  return (
    <>
      {view}
      <UpdateBanner />
    </>
  );
}

/** Owner side: costing app + orders, behind the PIN once online ordering is set up. */
function OwnerApp({ route }: { route: string[] }) {
  const data = useData();
  const access = useOwnerAccess();
  const [section, id, action] = route;
  useAutoPublishMenu(data, access.loggedIn);
  useOrderPolling(access.loggedIn && section !== 'orders', 120000); // background check every 2 min
  const { orders } = useOrdersState();
  const badge = attentionCount(orders);
  useEffect(() => {
    document.title = badge ? `(${badge}) Bowl Sowl` : 'Bowl Sowl';
  }, [badge]);

  if (access.locked && access.server === 'checking') return <div className="empty">Loading…</div>;
  if (access.locked) return <OwnerLock />;

  let page;
  if (data.loading) page = <div className="empty">Loading your kitchen…</div>;
  else if (section === 'orders') page = <Orders data={data} server={access.server} />;
  else if (section === 'ingredients' && id) page = <IngredientDetail id={id} data={data} />;
  else if (section === 'ingredients') page = <Ingredients data={data} />;
  else if (section === 'recipes' && id === 'new') page = <RecipeEditor data={data} />;
  else if (section === 'recipes' && id && action === 'edit') page = <RecipeEditor id={id} data={data} />;
  else if (section === 'recipes' && id) page = <RecipeDetail id={id} data={data} />;
  else if (section === 'recipes') page = <Recipes data={data} />;
  else if (section === 'reports') page = <Reports data={data} />;
  else if (section === 'settings') page = <SettingsPage data={data} server={access.server} />;
  else page = <Dashboard data={data} />;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/" aria-label="Bowl Sowl – Home">
            <Wordmark />
          </a>
          <nav className="nav" aria-label="Main">
            {NAV.map(([key, label, icon]) => (
              <a key={key} href={'#/' + key} className={section === key || (!NAV.some((n) => n[0] === section) && key === 'dashboard') ? 'active' : ''}>
                <span className="nav-icon">
                  <Icon name={icon} size={20} />
                  {key === 'orders' && badge > 0 && <span className="nav-badge" aria-label={`${badge} orders need action`}>{badge}</span>}
                </span>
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

export default function App() {
  const route = useRoute();
  if (route[0] === 'home' || route[0] === '') return (<><Home /><UpdateBanner /></>);
  if (route[0] === 'order') return <CustomerApp route={route} />;
  return <OwnerApp route={route} />;
}
