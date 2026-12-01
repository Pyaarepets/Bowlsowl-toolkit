import { Wordmark } from '../components/Icon';

/** Opening screen: Customer ordering or the Bowl Sowl owner app. */
export default function Home() {
  return (
    <div className="home">
      <Wordmark height={120} />
      <div className="home-cards">
        <a className="home-card primary" href="#/order">
          <span className="home-emoji" aria-hidden="true">🥣</span>
          <b>Order food</b>
          <span>See the menu, add to cart and pay by UPI</span>
        </a>
        <a className="home-card" href="#/dashboard">
          <span className="home-emoji" aria-hidden="true">🔐</span>
          <b>Bowl Sowl</b>
          <span>Owner: orders, recipes, costing</span>
        </a>
      </div>
    </div>
  );
}
