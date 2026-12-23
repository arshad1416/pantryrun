/**
 * The real relay server on this machine, with made-up prices instead of the
 * price database, so the tour can use sharing, backup and trip planning
 * without touching the live server.
 */
const path = require('path');

const relayDir = path.join(__dirname, '../../relay-server');
const reader = require(path.join(relayDir, 'prices/turso-reader.js'));

const STORES = {
  nofrills: ['No Frills', 1],
  freshco: ['FreshCo', 1.04],
  walmart: ['Walmart', 0.98],
  'real-canadian-superstore': ['Real Canadian Superstore', 1.02],
  costco: ['Costco', 0.9],
};
// name, base price, amount, unit, stores that carry it
const GOODS = [
  ['2% Milk 4 L', 6.29, 4, 'l', 'all'],
  ['Large Eggs 12 pack', 4.18, 12, 'ea', 'all'],
  ['Bananas', 0.69, 1, 'lb', 'all'],
  ['Whole Wheat Bread 675 g', 3.49, 675, 'g', 'nofrills freshco walmart'],
  ['Salted Butter 454 g', 6.49, 454, 'g', 'all'],
  ['Cheddar Cheese 400 g', 7.99, 400, 'g', 'nofrills walmart costco'],
  ['Chicken Breast 1 kg', 14.99, 1, 'kg', 'freshco walmart costco'],
  ['Baby Spinach 312 g', 4.99, 312, 'g', 'nofrills walmart'],
  ['Basmati Rice 2 kg', 8.99, 2, 'kg', 'all'],
  ['Spaghetti Pasta 900 g', 2.29, 900, 'g', 'nofrills freshco real-canadian-superstore'],
  ['Tomatoes 1 kg', 3.29, 1, 'kg', 'all'],
  ['Ground Coffee 930 g', 13.99, 930, 'g', 'walmart costco'],
];

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString();

function shelfRows() {
  return GOODS.flatMap(([name, base, amount, unit, where], g) =>
    Object.entries(STORES)
      .filter(([id]) => where === 'all' || where.split(' ').includes(id))
      .map(([id, [storeName, factor]], s) => {
        const price = Math.round(base * factor * (1 + ((g * 7 + s * 5) % 9) / 40) * 100) / 100;
        return {
          store_id: id, store_name: storeName, name, name_clean: name.toLowerCase(),
          price: price.toFixed(2), price_real: price, unit: `${amount} ${unit}`, image_url: null,
          brand: null, category: null, is_on_sale: 0, sale_price: null, was_price: null,
          scraped_at: day(-1).slice(0, 19).replace('T', ' '),
        };
      }));
}

const dealRows = () => [
  { merchant: 'FreshCo', name: 'Bananas', price: '0.49', price_real: 0.49, post_price_text: '/lb', image_url: null, valid_from: day(-2), valid_to: day(4) },
];

reader.isConfigured = () => true;
reader.query = async (sql) =>
  sql.includes('coverage_fsa') ? [{ coverage_fsa: 'M5V' }] : sql.includes('flipp_deals') ? dealRows() : shelfRows();

require(path.join(relayDir, 'server.js'));
