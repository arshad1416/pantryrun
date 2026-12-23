/**
 * Grocery catalog — the one place that knows what a common grocery item is:
 * its aisle (category), how Ontario grocers sell it (default unit and
 * quantity), its icon, and the brands people usually choose between.
 *
 * Units, sizes and brands are calibrated against the StopHop scrape (the
 * Turso tables the relay serves: Loblaw banners, Dec 2026): milk by the 2 L
 * carton, onions by the 3 lb bag, loose produce and meat by weight. A new line can
 * then be priced against real offers instead of a bare "1 pcs".
 * Every unit here is one src/pricing/quantity.ts understands.
 *
 * Matching is by whole words only: "Toilet Paper" must never match "oil",
 * and "Pineapple" must never match "apple".
 */

import type { BuiltInCategory, WeightUnit } from '../types';

export interface CatalogItem {
  name: string;
  /** Other names for the same item, lowercase. The name itself is implied. */
  aliases: string[];
  category: BuiltInCategory;
  unit: string;
  quantity: number;
  /** Fresh food sold by weight: a usual amount in each unit (see utils/freshWeight). */
  byWeight?: Record<WeightUnit, number>;
  emoji: string;
  /** Brands commonly sold in Canada; empty for loose produce. */
  brands: string[];
}

const HOUSE = ['No Name', "President's Choice", 'Great Value', 'Compliments', 'Selection'];

const c = (
  name: string,
  category: BuiltInCategory,
  quantity: number,
  unit: string,
  emoji: string,
  aliases: string[] = [],
  brands: string[] = [],
): CatalogItem => ({ name, aliases, category, unit, quantity, emoji, brands });

/** Fresh food sold by weight. Bagged items list no more kilograms than the usual bag holds. */
const w = (
  name: string,
  category: BuiltInCategory,
  byWeight: Record<WeightUnit, number>,
  emoji: string,
  aliases: string[] = [],
  brands: string[] = [],
): CatalogItem => ({ ...c(name, category, byWeight.lb, 'lb', emoji, aliases, brands), byWeight });

export const GROCERY_CATALOG: CatalogItem[] = [
  // ─── Produce ───────────────────────────────────────────────────────────
  w('Apples', 'produce', { lb: 4, kg: 1.5 }, '🍎', ['apple', 'gala', 'mcintosh', 'honeycrisp', 'granny smith']),
  w('Bananas', 'produce', { lb: 2, kg: 1 }, '🍌', ['banana']),
  w('Oranges', 'produce', { lb: 3, kg: 1 }, '🍊', ['orange', 'navel orange']),
  c('Clementines', 'produce', 1, 'box', '🍊', ['clementine', 'mandarin', 'mandarins', 'cuties']),
  w('Grapes', 'produce', { lb: 2, kg: 1 }, '🍇', ['grape', 'green grapes', 'red grapes']),
  c('Strawberries', 'produce', 1, 'pack', '🍓', ['strawberry'], ['Driscoll\'s']),
  c('Blueberries', 'produce', 1, 'pack', '🫐', ['blueberry']),
  c('Raspberries', 'produce', 1, 'pack', '🍓', ['raspberry']),
  c('Watermelon', 'produce', 1, 'pcs', '🍉', []),
  c('Lemons', 'produce', 3, 'pcs', '🍋', ['lemon']),
  c('Limes', 'produce', 4, 'pcs', '🍋', ['lime']),
  w('Pears', 'produce', { lb: 2, kg: 1 }, '🍐', ['pear']),
  w('Peaches', 'produce', { lb: 2, kg: 1 }, '🍑', ['peach']),
  w('Cherries', 'produce', { lb: 1, kg: 0.5 }, '🍒', ['cherry']),
  c('Mango', 'produce', 2, 'pcs', '🥭', ['mangoes', 'mangos']),
  c('Pineapple', 'produce', 1, 'pcs', '🍍', ['pineapples']),
  c('Kiwi', 'produce', 1, 'pack', '🥝', ['kiwis', 'kiwifruit']),
  c('Avocados', 'produce', 2, 'pcs', '🥑', ['avocado']),
  w('Tomatoes', 'produce', { lb: 2, kg: 1 }, '🍅', ['tomato', 'roma tomatoes', 'cherry tomatoes', 'tomatoes on the vine']),
  w('Potatoes', 'produce', { lb: 5, kg: 2 }, '🥔', ['potato', 'russet potatoes', 'yellow potatoes']),
  w('Sweet Potatoes', 'produce', { lb: 2, kg: 1 }, '🍠', ['sweet potato', 'yam', 'yams']),
  w('Onions', 'produce', { lb: 3, kg: 1 }, '🧅', ['onion', 'yellow onions', 'red onions', 'cooking onions']),
  c('Green Onions', 'produce', 1, 'bunch', '🧅', ['green onion', 'scallions', 'scallion']),
  c('Garlic', 'produce', 1, 'pack', '🧄', []),
  w('Ginger', 'produce', { lb: 0.25, kg: 0.1 }, '🌿', ['ginger root']),
  c('Carrots', 'produce', 454, 'g', '🥕', ['carrot', 'baby carrots']),
  c('Celery', 'produce', 1, 'pcs', '🥬', []),
  c('Cucumber', 'produce', 1, 'pcs', '🥒', ['cucumbers', 'english cucumber']),
  c('Bell Peppers', 'produce', 3, 'pcs', '🫑', ['bell pepper', 'red pepper', 'green pepper', 'sweet peppers']),
  w('Hot Peppers', 'produce', { lb: 0.25, kg: 0.1 }, '🌶️', ['chili', 'chilies', 'jalapeno', 'jalapenos']),
  c('Broccoli', 'produce', 1, 'pcs', '🥦', []),
  c('Cauliflower', 'produce', 1, 'pcs', '🥦', []),
  c('Lettuce', 'produce', 1, 'pcs', '🥬', ['romaine', 'iceberg lettuce'], ["President's Choice", "PC Organics", "GoodLeaf", "Inspired Leaves", "Vision Greens"]),
  c('Spinach', 'produce', 1, 'pack', '🥬', ['baby spinach']),
  c('Salad Mix', 'produce', 1, 'pack', '🥗', ['salad', 'spring mix', 'caesar salad kit', 'salad kit'], ['Dole', 'Fresh Express', 'Earthbound Farm']),
  c('Kale', 'produce', 1, 'bunch', '🥬', []),
  c('Cabbage', 'produce', 1, 'pcs', '🥬', []),
  c('Mushrooms', 'produce', 227, 'g', '🍄', ['mushroom']),
  c('Corn', 'produce', 4, 'pcs', '🌽', ['corn on the cob', 'sweet corn']),
  c('Zucchini', 'produce', 2, 'pcs', '🥒', []),
  c('Eggplant', 'produce', 1, 'pcs', '🍆', []),
  c('Squash', 'produce', 1, 'pcs', '🎃', ['butternut squash', 'acorn squash', 'pumpkin']),
  c('Asparagus', 'produce', 1, 'bunch', '🌱', []),
  w('Green Beans', 'produce', { lb: 1, kg: 0.5 }, '🌱', ['peas', 'snap peas', 'snow peas']),
  w('Beets', 'produce', { lb: 2, kg: 1 }, '🥔', ['beet', 'radishes', 'radish', 'turnip', 'turnips']),
  c('Arugula', 'produce', 1, 'pack', '🥬', []),
  c('Fresh Herbs', 'produce', 1, 'bunch', '🌿', ['herbs', 'basil', 'parsley', 'cilantro', 'dill', 'mint', 'rosemary', 'thyme']),

  // ─── Dairy & eggs ──────────────────────────────────────────────────────
  c('Milk', 'dairy', 2, 'L', '🥛', ['2% milk', 'skim milk', 'whole milk', 'homo milk', '1% milk', 'lactose free milk', 'lactose-free milk'], ["Lactantia", "President's Choice", "Dairyland", "Neilson", "Beatrice", "Natrel", "Fairlife", "No Name", "Sealtest", "Great Value"]),
  c('Cream', 'dairy', 473, 'ml', '🥛', ['coffee cream', 'whipping cream', 'half and half', 'table cream', 'sour cream'],
    ['Natrel', 'Neilson', 'Lactantia', 'Gay Lea', 'Sealtest']),
  c('Eggs', 'dairy', 1, 'dozen', '🥚', ['egg', 'dozen eggs'], ["Burnbrae Farms", "No Name", "PC Blue Menu", "PC Organics", "Gray Ridge", "President's Choice", "Conestoga Eggs", "Foremost"]),
  c('Butter', 'dairy', 454, 'g', '🧈', ['salted butter', 'unsalted butter'], ["Lactantia", "President's Choice", "Gay Lea", "No Name", "PC Organics", "Stirling"]),
  c('Cheese', 'dairy', 400, 'g', '🧀', ['cheddar', 'mozzarella', 'marble cheese', 'shredded cheese', 'cheese slices', 'parmesan', 'feta'], ["Saputo", "No Name", "Armstrong", "Kraft", "Balderson", "Cracker Barrel", "Black Diamond", "PC Black Label", "President's Choice"]),
  c('Cream Cheese', 'dairy', 250, 'g', '🧀', [], ['Philadelphia', 'Black Diamond', ...HOUSE]),
  c('Paneer', 'dairy', 400, 'g', '🧀', ['halloumi']),
  c('Ghee', 'dairy', 400, 'g', '🧈', []),
  c('Yogurt', 'dairy', 650, 'g', '🥣', ['yoghurt', 'greek yogurt'], ['Oikos', 'Liberté', 'Astro', 'Activia', 'iÖGO', 'Danone', 'Olympic', ...HOUSE]),

  // ─── Meat & seafood ────────────────────────────────────────────────────
  w('Chicken Breast', 'meat', { lb: 2, kg: 1 }, '🍗', ['chicken breasts', 'chicken'], ["President's Choice", "Maple Leaf", "PC Blue Menu", "No Name", "Sufra", "Watson Ridge", "Olymel", "Yorkshire Valley Farms"]),
  w('Chicken Thighs', 'meat', { lb: 2, kg: 1 }, '🍗', ['chicken thigh']),
  w('Chicken Wings', 'meat', { lb: 2, kg: 1 }, '🍗', ['wings', 'chicken wing']),
  c('Whole Chicken', 'meat', 1, 'pcs', '🍗', ['rotisserie chicken', 'roast chicken']),
  w('Ground Beef', 'meat', { lb: 1, kg: 0.5 }, '🥩', ['lean ground beef', 'extra lean ground beef', 'minced beef', 'hamburger meat'], ["Butcher's Choice", "President's Choice", "Fontaine Family", "Silvo", "Shefa"]),
  w('Steak', 'meat', { lb: 1, kg: 0.5 }, '🥩', ['beef steak', 'striploin', 'ribeye', 'sirloin', 'beef']),
  w('Pork Chops', 'meat', { lb: 2, kg: 1 }, '🥩', ['pork chop', 'pork', 'pork loin', 'pork tenderloin']),
  w('Ground Turkey', 'meat', { lb: 1, kg: 0.5 }, '🍗', ['turkey']),
  c('Burgers', 'meat', 1, 'box', '🍔', ['burger', 'hamburgers', 'burger patties', 'veggie burgers'], ['Schneiders', 'Beyond Meat', ...HOUSE]),
  w('Ribs', 'meat', { lb: 2, kg: 1 }, '🍖', ['back ribs', 'short ribs']),
  c('Bacon', 'meat', 375, 'g', '🥓', [], ["President's Choice", "Schneiders", "Maple Leaf", "No Name", "Maple Lodge Farms", "Hormel", "Lafleur", "Mitchell's Gourmet Foods"]),
  c('Ham', 'meat', 175, 'g', '🥓', ['sliced ham', 'deli ham', 'deli meat', 'cold cuts'], ['Maple Leaf', 'Schneiders', 'Olymel', 'Piller\'s']),
  c('Sausages', 'meat', 500, 'g', '🌭', ['sausage', 'italian sausage', 'breakfast sausage'], ['Schneiders', 'Maple Leaf', 'Piller\'s', "Johnsonville"]),
  c('Hot Dogs', 'meat', 450, 'g', '🌭', ['hot dog', 'wieners', 'wiener', 'franks'], ['Schneiders', 'Maple Leaf', 'Shopsy\'s']),
  w('Salmon', 'meat', { lb: 1, kg: 0.5 }, '🐟', ['salmon fillet', 'salmon fillets', 'atlantic salmon'], ["President's Choice", "Seaquest", "High Liner", "No Name", "Nanuk", "PC Blue Menu"]),
  c('Fish Fillets', 'meat', 400, 'g', '🐟', ['fish', 'tilapia', 'cod', 'haddock', 'basa', 'trout'], ['High Liner', ...HOUSE]),
  c('Shrimp', 'meat', 340, 'g', '🦐', ['prawns', 'prawn'], ['Clearwater', 'High Liner', ...HOUSE]),
  c('Tofu', 'meat', 454, 'g', '🧊', [], ['Sunrise', 'Soyganic', 'Unisoya']),

  // ─── Bakery ────────────────────────────────────────────────────────────
  c('Bread', 'bakery', 1, 'loaf', '🍞', ['white bread', 'whole wheat bread', 'sandwich bread', 'loaf', 'sourdough'], ["Country Harvest", "No Name", "President's Choice", "Wonder", "D'Italiano", "Dempster's", "Rudolphs", "Silver Hills"]),
  c('Bagels', 'bakery', 1, 'pack', '🥯', ['bagel'], ["Dempster's", 'St-Viateur', 'Montreal', ...HOUSE]),
  c('Croissants', 'bakery', 1, 'pack', '🥐', ['croissant']),
  c('Tortillas', 'bakery', 1, 'pack', '🫓', ['tortilla', 'wraps', 'wrap'], ["President's Choice", "Casa Mendosa", "Old El Paso", "Mission"]),
  c('Buns', 'bakery', 1, 'pack', '🍞', ['hamburger buns', 'hot dog buns', 'dinner rolls', 'rolls', 'bun'], ["Dempster's", 'Wonder', 'Ace', ...HOUSE]),
  c('Muffins', 'bakery', 1, 'pack', '🧁', ['muffin', 'english muffins'], ["Dempster's", "McGavin's", ...HOUSE]),
  c('Pita', 'bakery', 1, 'pack', '🫓', ['pita bread', 'naan']),

  // ─── Frozen ────────────────────────────────────────────────────────────
  c('Frozen Pizza', 'frozen', 1, 'box', '🍕', ['pizza'], ["Delissio", "Dr. Oetker", 'McCain', ...HOUSE]),
  c('Ice Cream', 'frozen', 1.5, 'L', '🍨', ['gelato'], ["Chapman's", 'Breyers', 'Häagen-Dazs', 'Kawartha Dairy', 'Nestlé', ...HOUSE]),
  c('Frozen Vegetables', 'frozen', 750, 'g', '🥦', ['frozen veggies', 'frozen peas', 'frozen corn', 'mixed vegetables'], ['Green Giant', 'McCain', ...HOUSE]),
  c('Ice', 'frozen', 1, 'bag', '🧊', ['ice cubes', 'bag of ice']),
  c('Frozen Fruit', 'frozen', 600, 'g', '🍓', ['frozen berries', 'frozen strawberries', 'frozen mango'], ['Europe\'s Best', ...HOUSE]),
  c('French Fries', 'frozen', 1, 'kg', '🍟', ['fries', 'frozen fries'], ['McCain', 'Cavendish', ...HOUSE]),
  c('Frozen Waffles', 'frozen', 1, 'box', '🧇', ['waffles', 'waffle'], ['Eggo', ...HOUSE]),
  c('Chicken Nuggets', 'frozen', 800, 'g', '🍗', ['nuggets', 'chicken strips'], ['Maple Leaf', 'Janes', 'Pinty\'s', ...HOUSE]),

  // ─── Pantry ────────────────────────────────────────────────────────────
  c('Rice', 'pantry', 2, 'kg', '🍚', ['basmati rice', 'jasmine rice', 'white rice', 'brown rice'], ["Ben's Original", "Tilda", "Rooster", "Suraj", "Jasmine Gold", "No Name", "Dainty", "President's Choice"]),
  c('Pasta', 'pantry', 410, 'g', '🍝', ['spaghetti', 'penne', 'fusilli', 'macaroni', 'noodles', 'linguine', 'rotini', 'lasagna'], ["Barilla", "Catelli", "No Name", "De Cecco", "President's Choice", "Rummo", "Italpasta", "PC Black Label"]),
  c('Pasta Sauce', 'pantry', 650, 'ml', '🥫', ['tomato sauce', 'marinara', 'spaghetti sauce'], ['Ragú', 'Classico', 'Prego', 'Primo', 'Unico', ...HOUSE]),
  c('Olive Oil', 'pantry', 1, 'L', '🫒', ['extra virgin olive oil', 'evoo'], ["Bertolli", "Terra Delyssa", "President's Choice", "No Name", "PC Splendido", "Gallo", "Colavita"]),
  c('Vegetable Oil', 'pantry', 1.89, 'L', '🛢️', ['canola oil', 'cooking oil', 'sunflower oil'], ['Mazola', 'Crisco', ...HOUSE]),
  c('Flour', 'pantry', 2.5, 'kg', '🌾', ['all purpose flour', 'all-purpose flour'], ["Robin Hood", "No Name", "President's Choice", "Five Roses", "Aashirvaad", "Bob's Red Mill", "PC Organics"]),
  c('Sugar', 'pantry', 1, 'kg', '🍬', ['white sugar', 'brown sugar', 'granulated sugar'], ["Lantic", "Rogers", "PC Organics", "No Name", "Redpath", "In The Raw"]),
  c('Salt', 'pantry', 1, 'kg', '🧂', ['sea salt', 'table salt'], ['Windsor', 'Sifto', ...HOUSE]),
  c('Black Pepper', 'pantry', 100, 'g', '🧂', ['pepper', 'ground pepper', 'peppercorns'], ['Club House', 'Kirkland Signature', ...HOUSE]),
  c('Spices', 'pantry', 1, 'jar', '🧂', ['spice', 'cinnamon', 'paprika', 'cumin', 'oregano', 'chili powder', 'garlic powder'], ['Club House', 'Simply Organic', ...HOUSE]),
  c('Cereal', 'pantry', 1, 'box', '🥣', ['cheerios', 'corn flakes', 'granola'], ["Kellogg's", "General Mills", "Post", "Quaker", "Cap'n Crunch", "Nestlé", "Kashi", "President's Choice"]),
  c('Oatmeal', 'pantry', 1, 'kg', '🥣', ['oats', 'rolled oats', 'quick oats'], ['Quaker', 'Robin Hood', ...HOUSE]),
  c('Peanut Butter', 'pantry', 1, 'kg', '🥜', ['nut butter', 'almond butter'], ["Kraft", "No Name", "PC Blue Menu", "Adams", "Nuts to You", "PC Organics", "Fatso", "Skippy"]),
  c('Jam', 'pantry', 500, 'ml', '🍓', ['jelly', 'preserves', 'strawberry jam'], ['E.D. Smith', "Smucker's", 'Kraft', ...HOUSE]),
  c('Honey', 'pantry', 500, 'g', '🍯', [], ['Billy Bee', 'Western Family', ...HOUSE]),
  c('Maple Syrup', 'pantry', 540, 'ml', '🍁', ['syrup', 'pancake syrup'], ['Aunt Jemima', 'Uncle Luke\'s', ...HOUSE]),
  c('Canned Tomatoes', 'pantry', 1, 'can', '🥫', ['diced tomatoes', 'crushed tomatoes', 'tomato paste'], ['Aylmer', 'Primo', 'Unico', 'Hunt\'s', ...HOUSE]),
  c('Canned Beans', 'pantry', 1, 'can', '🥫', ['beans', 'black beans', 'chickpeas', 'kidney beans', 'baked beans', 'lentils'], ['Unico', 'Heinz', 'Clark', 'Primo', ...HOUSE]),
  c('Canned Tuna', 'pantry', 1, 'can', '🐟', ['tuna'], ['Clover Leaf', 'Rio Mare', 'Gold Seal', ...HOUSE]),
  c('Soup', 'pantry', 1, 'can', '🍲', ['broth', 'chicken broth', 'stock', 'canned soup'], ["Campbell's", 'Habitant', 'Knorr', ...HOUSE]),
  c('Ketchup', 'pantry', 1, 'L', '🍅', [], ['Heinz', 'French\'s', ...HOUSE]),
  c('Mustard', 'pantry', 400, 'ml', '🌭', [], ["French's", 'Heinz', 'Maille', ...HOUSE]),
  c('Mayonnaise', 'pantry', 890, 'ml', '🫙', ['mayo'], ["Hellmann's", 'Kraft', ...HOUSE]),
  c('Salad Dressing', 'pantry', 475, 'ml', '🫙', ['dressing', 'ranch'], ['Kraft', "Renée's", "Newman's Own", ...HOUSE]),
  c('Vinegar', 'pantry', 1, 'L', '🫙', ['white vinegar', 'balsamic vinegar'], ['Heinz', 'Allen\'s', ...HOUSE]),
  c('Soy Sauce', 'pantry', 500, 'ml', '🫙', [], ['Kikkoman', 'VH', 'Lee Kum Kee', ...HOUSE]),
  c('Crackers', 'pantry', 1, 'box', '🍘', ['cracker', 'triscuit', 'ritz'], ['Christie', 'Breton', ...HOUSE]),
  c('Chips', 'pantry', 1, 'bag', '🥔', ['potato chips', 'tortilla chips'], ["Lay's", 'Ruffles', 'Doritos', 'Old Dutch', 'Miss Vickie\'s', ...HOUSE]),
  c('Cookies', 'pantry', 1, 'pack', '🍪', ['cookie', 'biscuits'], ['Christie', 'Dare', 'Oreo', 'Chips Ahoy!', ...HOUSE]),
  c('Chocolate', 'pantry', 1, 'pcs', '🍫', ['chocolate bar', 'candy'], ['Cadbury', 'Lindt', "Hershey's", 'Nestlé', 'Ferrero']),
  c('Marshmallows', 'pantry', 1, 'bag', '🍡', ['marshmallow'], ['Jet-Puffed', ...HOUSE]),
  c('Dried Fruit', 'pantry', 1, 'bag', '🍇', ['raisins', 'dates', 'dried cranberries']),
  c('Gum', 'pantry', 1, 'pack', '🍬', ['chewing gum']),
  c('Dip', 'pantry', 1, 'pack', '🥣', ['salsa', 'hummus', 'guacamole', 'tzatziki'], ['Tostitos', 'Fontaine Santé', ...HOUSE]),
  c('Quinoa', 'pantry', 1, 'bag', '🌾', ['couscous']),
  c('Baking Supplies', 'pantry', 1, 'pcs', '🧁', ['baking powder', 'baking soda', 'yeast', 'vanilla', 'vanilla extract', 'corn starch'], ['Magic', "Fleischmann's", 'Club House', ...HOUSE]),
  c('Popcorn', 'pantry', 1, 'box', '🍿', [], ['Orville Redenbacher\'s', 'Act II', ...HOUSE]),
  c('Nuts', 'pantry', 1, 'bag', '🥜', ['almonds', 'cashews', 'peanuts', 'walnuts', 'mixed nuts'], ['Planters', 'Kirkland Signature', ...HOUSE]),
  c('Coconut Milk', 'pantry', 1, 'can', '🥥', [], ['Thai Kitchen', 'Aroy-D', ...HOUSE]),
  c('Plant Milk', 'beverages', 1.89, 'L', '🥛', ['almond milk', 'oat milk', 'soy milk', 'cashew milk'], ['Silk', 'Oatly', 'Califia Farms', 'Natrel', 'Earth\'s Own', ...HOUSE]),

  // ─── Beverages ─────────────────────────────────────────────────────────
  c('Water', 'beverages', 1, 'case', '💧', ['bottled water', 'spring water', 'sparkling water', 'water bottles'], ['Nestlé Pure Life', 'Eska', 'Naya', 'Perrier', 'San Pellegrino', 'Kirkland Signature', ...HOUSE]),
  c('Orange Juice', 'beverages', 1.36, 'L', '🧃', ['oj', 'juice', 'apple juice'], ["Tropicana", "President's Choice", "Simply", "Oasis", "No Name", "Del Monte", "SunRype", "Dole"]),
  c('Coffee', 'beverages', 930, 'g', '☕', ['ground coffee', 'coffee beans', 'k-cups', 'coffee pods'], ["President's Choice", "Maxwell House", "Starbucks", "Tim Hortons", "Kicking Horse", "Nescafé", "Lavazza", "No Name"]),
  c('Tea', 'beverages', 1, 'box', '🍵', ['tea bags', 'green tea', 'black tea'], ['Red Rose', 'Tetley', 'Lipton', 'Twinings', 'Salada', ...HOUSE]),
  c('Soda', 'beverages', 1, 'case', '🥤', ['pop', 'soft drinks', 'cola', 'coke', 'pepsi', 'ginger ale', 'sprite'], ['Coca-Cola', 'Pepsi', 'Canada Dry', 'Schweppes', '7UP', ...HOUSE]),
  c('Beer', 'beverages', 1, 'case', '🍺', [], ['Molson', 'Labatt', 'Sleeman', 'Corona', 'Stella Artois']),
  c('Wine', 'beverages', 750, 'ml', '🍷', []),

  // ─── Household & personal care ("other") ───────────────────────────────
  c('Toilet Paper', 'other', 1, 'pack', '🧻', ['bathroom tissue', 'toilet tissue', 'tp'], ["Royale", "Charmin", "Cottonelle", "President's Choice", "Cashmere", "Purex", "No Name"]),
  c('Paper Towels', 'other', 1, 'pack', '🧻', ['paper towel', 'kitchen towels'], ["Royale", "President's Choice", "No Name", "Bounty", "SpongeTowels"]),
  c('Facial Tissue', 'other', 1, 'box', '🧻', ['tissues', 'tissue', 'kleenex'], ['Kleenex', 'Scotties', 'Royale', ...HOUSE]),
  c('Napkins', 'other', 1, 'pack', '🧻', ['napkin', 'serviettes']),
  c('Dish Soap', 'other', 828, 'ml', '🧴', ['dishwashing liquid', 'dish detergent'], ["Dawn", "Palmolive", "The Unscented Company", "Mrs. Meyer's Clean Day", "Ivory", "Sunlight", "No Name"]),
  c('Dishwasher Pods', 'other', 1, 'box', '🧼', ['dishwasher detergent', 'dishwasher tabs'], ['Finish', 'Cascade', 'Sunlight', ...HOUSE]),
  c('Laundry Detergent', 'other', 1, 'bottle', '🧺', ['detergent', 'laundry pods', 'laundry soap'], ['Tide', 'Gain', 'Persil', 'Arm & Hammer', 'Sunlight', 'Kirkland Signature', ...HOUSE]),
  c('Fabric Softener', 'other', 1, 'bottle', '🧺', ['dryer sheets'], ['Downy', 'Bounce', 'Snuggle', ...HOUSE]),
  c('All-Purpose Cleaner', 'other', 1, 'bottle', '🧴', ['cleaner', 'bleach', 'disinfectant', 'cleaning spray', 'disinfecting wipes'], ['Lysol', 'Clorox', 'Mr. Clean', 'Vim', 'Windex', ...HOUSE]),
  c('Trash Bags', 'other', 1, 'box', '🗑️', ['garbage bags', 'trash bag', 'garbage bag', 'bin liners'], ['Glad', 'Hefty', ...HOUSE]),
  c('Aluminum Foil', 'other', 1, 'pcs', '🧻', ['foil', 'plastic wrap', 'cling wrap', 'parchment paper'], ['Alcan', 'Reynolds', 'Glad', ...HOUSE]),
  c('Zip Bags', 'other', 1, 'box', '🛍️', ['ziploc', 'sandwich bags', 'freezer bags'], ['Ziploc', 'Glad', ...HOUSE]),
  c('Hand Soap', 'other', 1, 'bottle', '🧼', ['soap', 'body wash', 'bar soap'], ['Dove', 'Softsoap', 'Dial', 'Irish Spring', ...HOUSE]),
  c('Shampoo', 'other', 1, 'bottle', '🧴', ['conditioner'], ['Pantene', 'Head & Shoulders', 'Dove', 'Herbal Essences', 'Garnier Fructis']),
  c('Toothpaste', 'other', 1, 'pcs', '🪥', ['toothbrush', 'floss', 'mouthwash'], ['Colgate', 'Crest', 'Sensodyne', 'Aquafresh', 'Oral-B']),
  c('Deodorant', 'other', 1, 'pcs', '🧴', [], ['Dove', 'Degree', 'Secret', 'Old Spice', 'Axe']),
  c('Diapers', 'other', 1, 'box', '👶', ['diaper', 'baby wipes', 'wipes', 'pull-ups'], ['Pampers', 'Huggies', 'Kirkland Signature', ...HOUSE]),
  c('Pet Food', 'other', 1, 'bag', '🐾', ['dog food', 'cat food', 'kibble', 'cat litter', 'dog treats'], ['Purina', 'Pedigree', 'Iams', 'Blue Buffalo', 'Royal Canin']),
  c('Vitamins', 'other', 1, 'bottle', '💊', ['vitamin', 'supplements', 'medicine', 'pain reliever', 'tylenol', 'advil'], ['Jamieson', 'Centrum', 'Webber Naturals', 'Life Brand']),
  c('Birthday Candles', 'other', 1, 'pack', '🎂', ['candles', 'candle']),
  c('Sponges', 'other', 1, 'pack', '🧽', ['sponge', 'scrubbers'], ['Scotch-Brite', ...HOUSE]),
  c('Light Bulbs', 'other', 1, 'pack', '💡', ['light bulb', 'bulbs']),
  c('Batteries', 'other', 1, 'pack', '🔋', ['battery'], ['Duracell', 'Energizer', ...HOUSE]),
];

// ─── Matching ────────────────────────────────────────────────────────────

function normalize(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim()} `;
}

/** Singular/plural tolerant variants of a phrase's last word. */
function phraseVariants(phrase: string): string[] {
  const p = normalize(phrase).trim();
  if (!p) return [];
  const out = new Set([p]);
  if (p.endsWith('ies')) out.add(p.slice(0, -3) + 'y');
  else if (p.endsWith('oes')) out.add(p.slice(0, -2));
  else if (p.endsWith('s') && !p.endsWith('ss')) out.add(p.slice(0, -1));
  if (p.endsWith('y')) out.add(p.slice(0, -1) + 'ies');
  else if (!p.endsWith('s')) {
    out.add(p + 's');
    out.add(p + 'es');
  }
  return [...out];
}

interface Phrase {
  text: string;
  item: CatalogItem;
}

/** Every phrase, longest first, so "coconut milk" beats "milk". */
const PHRASES: Phrase[] = GROCERY_CATALOG.flatMap((item) =>
  [item.name, ...item.aliases].flatMap((a) => phraseVariants(a).map((text) => ({ text, item }))),
).sort((a, b) => b.text.length - a.text.length);

/**
 * The catalog item a free-text name stands for, or null. Whole words only;
 * the longest matching phrase wins.
 */
export function findCatalogItem(name: string): CatalogItem | null {
  if (!name || typeof name !== 'string') return null;
  const text = normalize(name);
  if (!text.trim()) return null;
  for (const p of PHRASES) {
    if (text.includes(` ${p.text} `)) return p.item;
  }
  return null;
}
