/**
 * Default bank notification keyword bank for category inference.
 * Cleaned for word-boundary matching so generic bank SMS tokens ("dr", "credit",
 * "deposit", "fee", "master", "service", "jazz", "united", "nu", "pu", "pen")
 * never trigger false categories or false blocks.
 */

export type KeywordCategory =
  | 'Food'
  | 'Transport'
  | 'Bills'
  | 'Shopping'
  | 'Health'
  | 'Entertainment'
  | 'Salary'
  | 'Freelance'
  | 'Friends & family'
  | 'Education'
  | 'Charity'
  | 'Taxes & govt'
  | 'Finance'
  | 'Pets'
  | 'Other';

export type SpecialKeywordGroup = 'Transfer' | 'ATM';
export const SPECIAL_KEYWORD_GROUPS: SpecialKeywordGroup[] = ['Transfer', 'ATM'];

export function normalizeKeyword(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function uniqueKeywords(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const k = normalizeKeyword(raw);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out;
}

function kw(...items: string[]): string[] {
  return uniqueKeywords(items);
}

export const DEFAULT_CATEGORY_KEYWORDS: Record<KeywordCategory, string[]> = {
  Food: kw(
    'foodpanda', 'cheetay', 'mcdonalds', 'mcdonald', 'kfc', 'hardees', 'subway', 'burger king',
    'pizza hut', 'dominos', 'domino', 'papa johns', 'optp', 'howdy', 'daily deli',
    'broadway pizza', '14th street', 'cheezious', 'salt n pepper', 'monal', 'savour foods',
    'javed nihari', 'waheed kabab', 'ginyaki', 'chop chop wok', 'yum chinese', 'pfchangs',
    'nandos', 'tgifridays', 'bundu khan', 'butt karahi', 'nisa sultan', 'bbq tonight',
    'tandoori', 'do darya', 'kolachi', 'xanders', 'mews', 'lals', 'gloria jean', 'gloria jeans',
    'cbtd', 'coffee bean', 'second cup', 'tim hortons', 'burning brownie', 'english tea house',
    'cinnabon', 'coneheads', 'dunkin', 'krispy kreme', 'baskin robbins', 'cold stone',
    'chaman ice cream', 'sweet creme', 'fritz', 'jay bees', 'tehzeeb', 'gourmet', 'jalal sons',
    'layers bake shop', 'layersbake shop', 'kitchen cuisine', 'masoom', 'baba bakers',
    'pie in the sky', 'hobnob', 'kababjees', 'pizza max', 'california pizza', 'yasir broast',
    'al nakhal', 'student biryani', 'naseeb biryani', 'wimpy', 'ginsoy', 'novu', 'bamboo union',
    'the wok', 'mandarin kitchen', 'arcadian', 'cafe aylanto', 'by the way', 'costa coffee',
    'hajibbq', 'madni', 'shinwari', 'afridi', 'namak mandi', 'taj mahal', 'deans', 'bismillah',
    'mashallah', 'restaurant', 'dhaba', 'coffee', 'cafe', 'chaiiwala', 'chotu chaiwala',
    'quetta tea', 'chai khana', 'burger lab', 'roasters', 'smash burger', 'the daily', 'oishi',
    'fuji', 'suki sushi', 'mirchi', 'tabaq', 'lasania', 'ziafat', 'covo', 'marco polo',
    'englishteahouse', 'chaat', 'gol gappa', 'pan shop', 'khokha', 'tandoor', 'halwa puri',
    'food street', 'gawalmandi', 'hussainabad', 'boat basin', 'mm alam', 'food court',
    'cafe zouk', 'pompei', 'burger', 'pizza', 'shawarma', 'karahi', 'handi', 'bbq', 'tikka',
    'malai boti', 'roll paratha', 'kulfi', 'falooda', 'metro cash', 'carrefour', 'hyperstar',
    'imtiaz', 'al fatah', 'csd', 'chase up', 'chase value', 'qne', 'pandamart', 'krave mart',
    'naheed', 'greenvalley', 'shaheen grocer', 'grocerapp', 'grocers', 'supermarket',
    'superstore', 'minimart', 'bachat bazar', 'kisan', 'vegetable', 'sabroso', 'k&ns',
    'dawn bread', 'olpers', 'nestle', 'bakery', 'meat one', 'pk meat', 'dmart', 'daraz dmart',
    'utility store', 'bismillah mart', 'cash and carry', 'cashand carry', 'save mart', 'sb store',
    'hkb', 'springs', 'rainbow cash', 'd watson', 'bin hashim', 'general store', 'provision',
    'ration', 'chawal', 'sabzimandi', 'kiryana', 'madina', 'makkah store', 'hassan store',
    'meatshop', 'butcher', 'poultry', 'fishmarket', 'bismillah grocery', 'alfatah', 'jalalsons',
    'd-mart', 'day fresh', 'premas', 'rooh afza', 'jam e shirin', 'tapal', 'lipton', 'spices',
    'national foods', 'meezan oil', 'dalda', 'sufi oil', 'eva oil', 'canolive', 'guard rice',
    'biscuit', 'english biscuit', 'peek freans', 'super crisp', 'lays', 'kurkure', 'nimco'
  ),
  Transport: kw(
    'pso', 'shell', 'total parco', 'attock', 'hascol', 'byco', 'go petrol', 'cnergyico',
    'macgas', 'admore', 'beenergy', 'pumas', 'gas station', 'fuel station', 'petrol pump',
    'petrol', 'fuel', 'cng', 'diesel', 'hi-octane', 'h-octane', 'v-power', 'excellium', 'altron',
    'lubes', 'lubricant', 'engine oil', 'caltex', 'havoline', 'zic', 'liquimoly', 'aisin',
    'suzuki motors', 'honda center', 'toyota motors', 'kia motors', 'hyundai', 'changan', 'haval',
    'mg motors', 'peugeot', 'autoworkshop', 'general tyre', 'panther', 'wheel balancing',
    'alignment', 'car wash', 'detailing', 'servicestation', 'meclube', 'ags battery', 'exide',
    'osaka', 'auto store', 'autostore', 'pakwheels', 'sehgal motors', 'mechanic', 'denting',
    'toll plaza', 'm-tag', 'mtag', 'fwo', 'motorway', 'parking', 'car accessories', 'seat cover',
    'alloy rim', 'helmet', 'yamaha', 'honda motorcycle', 'united motors', 'super star', 'chery',
    'proton', 'dfsk', 'audi', 'bmw', 'mercedes', 'shahnawaz', 'autoglass', 'car spa', 'uber',
    'careem', 'indrive', 'yango', 'bykea', 'swvl', 'airlink', 'daewoo', 'faisal movers',
    'bilal travel', 'niazi express', 'skyways', 'q connect', 'road master', 'railway',
    'pak railway', 'pia', 'air blue', 'airblue', 'serene air', 'air sial', 'flyjinnah', 'saudia',
    'emirates', 'qatar airways', 'etihad', 'thai airways', 'turkish airlines', 'salam air',
    'flydubai', 'booking.com', 'agoda', 'airbnb', 'sastaticket', 'bookme', 'pearlcontinental',
    'pc hotel', 'marriott', 'serena', 'ramada', 'holiday inn', 'flight', 'airline', 'bus ticket',
    'rent a car', 'cab', 'chauffeur', 'rickshaw', 'metro bus', 'orange line', 'green line', 'brt',
    'speedo', 'rent-a-car', 'avis', 'hertz', 'sixt', 'europcar', 'limo', 'transport', 'logistics',
    'tcs', 'dhl', 'leopards', 'leopard courier', 'm&p', 'trax', 'blue ex', 'courier'
  ),
  Bills: kw(
    'lesco', 'kelectric', 'k-electric', 'mepco', 'gepco', 'fesco', 'iesco', 'hesco', 'qesco',
    'pesco', 'sepco', 'ptcl', 'nayatel', 'stormfiber', 'transworld', 'cybernet', 'optix',
    'wi-tribe', 'ssgc', 'sngpl', 'gas bill', 'wapda', 'electricity bill', 'electric bill',
    'water bill', 'waterbill', 'wasa', 'kwsb', 'cda', 'lda', 'rda', 'dha', 'bahria town',
    'cantonment', 'ccb', 'utility bill', 'bill payment', 'suigas', 'sui northern', 'sui southern',
    'pindi board', 'wsssc', 'telecard', 'supernet', 'ntc', 'fiberlink', 'brain net',
    'municipal', 'solid waste', 'lmdc', 'jazz load', 'jazz package', 'jazz super card',
    'jazz bill', 'jazz postpaid', 'jazz prepaid', 'jazz wifi', 'jazzcashload', 'zong',
    'zong load', 'zong 4g', 'zong mbb', 'telenor load', 'telenor 4g', 'telenor package',
    'telenor bill', 'ufone', 'ufone load', 'ufone 4g', 'onic', 'warid', 'easyload',
    'super card', 'easypaisa load', 'easy pisa load', 'scratch card', 'data bundle',
    'mobile broadband', 'charji', 'evo', 'post pay', 'postpaid', 'prepaid', 'telecom',
    'mobile load', 'recharge', 'telco', 'airtime', 'top-up', 'topup', 'house rent', 'shop rent',
    'rent payment', 'landlord', 'tenant', 'lease', 'zameen', 'graana', 'ilaan', 'maintenance',
    'society fee', 'wapda town', 'plumber', 'electrician', 'carpenter', 'berger', 'brighto',
    'dulux', 'hardware', 'sanitary', 'marble', 'furniture', 'interwood', 'curtain', 'carpet',
    'decor', 'ikea', 'mattress', 'diamond supreme', 'master molty', 'construction', 'cement',
    'maple leaf', 'bestway', 'fauji cement', 'lucky cement', 'rebar', 'amreli', 'mughal steel',
    'ittefaq', 'architect', 'real estate', 'commitee', 'bisi'
  ),
  Shopping: kw(
    'daraz', 'aliexpress', 'amazon', 'elo', 'export left overs', 'khaadi', 'sapphire',
    'gul ahmed', 'ideas', 'junaid jamshed', 'junaidjamshed', 'j. fragrances', 'sana safinaz',
    'nishat linen', 'alkaram', 'asim jofa', 'maria b', 'ethnic', 'generation', 'outfitters',
    'breakout', 'ecs', 'ndure', 'bata', 'servis', 'stylo', 'borjan', 'hush puppies', 'adidas',
    'nike', 'puma', 'reebok', 'levis', 'dockers', 'mango', 'zara', 'miniso', 'mumuso', 'warda',
    'keyseria', 'kayseria', 'chinyere', 'bareeze', 'chenone', 'habitt', 'dawlance', 'haier',
    'orient', 'changhong', 'samsung', 'apple store', 'huawei', 'oppo', 'vivo', 'tecno', 'infinix',
    'xiaomi', 'mi store', 'telemart', 'shophive', 'homehopping', 'ishopping', 'vmart', 'czone',
    'hafeez center', 'emporium mall', 'packages mall', 'dolmen', 'lucky one', 'centaurus',
    'safa gold', 'giga mall', 'i-8 markaz', 'tariq road', 'liberty market', 'anarkali', 'jewelry',
    'ary jewellers', 'damas', 'tesoro', 'luggage', 'bachaa party', 'hopscotch', 'minnie minors',
    'pepperland', 'limelight', 'beechtree', 'zelbury', 'edenrobe', 'monark', 'royal tag',
    'charcoal', 'diners', 'uniworth', 'cambridge shop', 'shirt & tie', 'h&m', 'almirah',
    'boutique', 'tailor', 'stitching', 'fabric', 'electronics', 'gadget', 'computer', 'laptop',
    'mobile accessory', 'salon', 'parlor', 'barber', 'haircut', 'massage', 'makeup', 'kashees',
    'sabs', 'tariq amin', 'nabilas', 'aliya tipu', 'tony and guy', 'essensuals', 'gym', 'fitness',
    'shapes', 'aimfit', 'fittech', 'workout', 'yoga', 'zumba', 'crossfit', 'supplements',
    'protein', 'jacked nutrition', 'perfumania', 'sephora', 'body shop', 'bath and body',
    'loreal', 'garnier', 'nivea', 'sunsilk', 'pantene', 'shampoo', 'cosmetics', 'huda beauty',
    'riwaj', 'rivaj', 'medora', 'perfume', 'attar', 'ittar', 'trimmer', 'shaver', 'braun',
    'philips', 'beauty', 'aesthetic', 'laser hair', 'botox'
  ),
  Health: kw(
    'shifa', 'aga khan', 'aku', 'liaquat national', 'ziauddin', 'south city', 'patel hospital',
    'tabba', 'shaukat khanum', 'skmch', 'indus hospital', 'chughtai', 'chughtai lab', 'alnoor',
    'alnoor lab', 'citilab', 'shalamar', 'fatima memorial', 'doctors hospital', 'hameed latif',
    'hameedlatif', 'farooq hospital', 'ihc', 'maroof', 'quaid e azam hospital', 'pims',
    'polyclinic', 'poly clinic', 'pharmacy', 'chemist', 'shaheen chemist', 'shaheenchemist',
    'dvago', 'fazal din', 'servaid', 'clinix', 'sehat', 'dawai', 'medipak', 'getz', 'gsk',
    'abbott', 'sanofi', 'pfizer', 'doctor', 'clinic', 'dentist', 'ortho', 'derma', 'physio',
    'ultrasound', 'x-ray', 'mri', 'blood test', 'lab test', 'optician', 'eye care', 'eyecare',
    'glasses', 'agha khan lab', 'hospital', 'medical', 'carepharmacy', 'mahmood pharmacy',
    'health', 'wellness', 'panadol', 'surgimed', 'national hospital', 'jinnah hospital',
    'jinnahhospital', 'ganga ram', 'holy family', 'dispensary', 'homeopathy', 'hakeem', 'dental'
  ),
  Entertainment: kw(
    'subscription', 'subscriptions', 'subscribed', 'auto renew', 'auto-renew', 'netflix',
    'spotify', 'youtube premium', 'amazon prime', 'disney+', 'icflix', 'tapmad', 'starzplay',
    'osn', 'sony liv', 'xbox', 'playstation', 'steam', 'epic games', 'blizzard', 'pubg',
    'free fire', 'roblox', 'itunes', 'google play', 'tinder', 'bumble', 'muzmatch', 'cinema',
    'cinepax', 'nueplex', 'universal cinema', 'joyland', 'sindbad', 'super space', 'winterland',
    'onederland', 'fun city', 'playland', 'ticketwala', 'bookitnow', 'concert', 'festival',
    'exhibition', 'museum', 'zoo', 'safari park', 'ayub park', 'lake view', 'port grand',
    'go kart', 'bowling', 'snooker', 'billiard', 'gaming zone', 'arcade', 'trampoline',
    'theatre', 'alhamra', 'arts council', 'lok virsa'
  ),
  Salary: kw(
    'salary', 'payroll', 'wage', 'stipend', 'pension', 'allowance', 'bonus', 'compensation',
    'remuneration', 'hra', 'gratuity', 'provident fund', 'eobi', 'payslip',
    'salary credit', 'salary deposited'
  ),
  Freelance: kw(
    'upwork', 'fiverr', 'payoneer', 'freelancer.com', 'toptal', 'guru', 'peopleperhour', 'deel',
    'remote.com', 'wise', 'transferwise', 'paypal', 'stripe', '2checkout', 'paddle', 'amazon kdp',
    'adsense', 'google dublin', 'google ireland', 'apple ireland', 'appleireland', 'facebook ads',
    'meta ads', 'youtube', 'tiktok', 'patreon', 'substack', 'shopify', 'teespring', 'envato',
    'clickbank', 'cj affiliate', 'shareasale', 'upstack', 'crossover', 'dribbble', 'behance',
    'redbubble', 'commission', 'affiliate', 'cashback', 'cashback reward', 'earning', 'revenue'
  ),
  'Friends & family': kw(
    'family', 'friends', 'gift from', 'gift to', 'pocket money', 'from mom', 'from dad',
    'from brother', 'from sister', 'from wife', 'from husband', 'personal transfer'
  ),
  Education: kw(
    'school', 'college', 'university', 'lums', 'nust', 'giki', 'pieas', 'fast nu',
    'punjab university', 'uet', 'ned', 'uok', 'comsats', 'air university', 'iqra university',
    'szabist', 'lse', 'nca', 'roots school', 'beaconhouse', 'city school', 'lgs', 'lacas', 'kgs',
    'froebels', 'headstart', 'choueifat', 'dps', 'aps', 'army public', 'educators',
    'dar e arqam', 'smart school', 'tuition', 'kips', 'pgc', 'academy', 'coursera', 'udemy',
    'edx', 'skillshare', 'school fee', 'college fee', 'exam fee', 'tuition fee', 'semester fee',
    'admission fee', 'books', 'stationery', 'paramount', 'ferozsons', 'readings',
    'liberty books', 'oxford university press', 'book store', 'bookstore', 'uniform', 'hec',
    'scholarship', 'fpsc', 'ppsc', 'entry test', 'entrytest', 'mdcat', 'ecat', 'gat', 'gre',
    'toefl', 'ielts', 'british council', 'aeo'
  ),
  Charity: kw(
    'edhi', 'chhipa', 'saylani', 'jdc', 'alkhidmat', 'tcf', 'the citizens foundation',
    'shaukat khanum donation', 'indushospital donation', 'transparent hands', 'akhuwat', 'rizq',
    'zindigi trust', 'siut', 'care foundation', 'hidaya', 'al-mustafa', 'zakat', 'sadqa',
    'sadaqah', 'fitrana', 'fidiya', 'chanda', 'donation', 'charity', 'welfare', 'foundation',
    'mosque', 'masjid', 'madrasa', 'yateem khana', 'orphanage', 'flood relief', 'ehsaas',
    'bait ul maal', 'al-huda', 'dawateislami', 'minhaj', 'shifa foundation', 'unicef', 'wwf',
    'red crescent'
  ),
  'Taxes & govt': kw(
    'fbr', 'srbs', 'pra', 'kpra', 'srb', 'fbr tax', 'income tax', 'sales tax', 'atl',
    'e-challan', 'echallan', 'traffic police', 'ctp', 'nhmp', 'nadra', 'passport fee', 'domicile',
    'secp', 'weboc', 'pswe', 'customs', 'excise', 'token tax', 'vehicle registration',
    'arms license', 'driving license', 'cda tax', 'kda tax', 'withholding tax', 'e-sahulat',
    'stamp paper', 'stamppaper', 'lawyer fee', 'challan', 'penalty', 'pta tax', 'dirbs', 'psid'
  ),
  Finance: kw(
    'jubilee', 'efu', 'adamjee', 'tpl insurance', 'askari life', 'state life', 'igi insurance',
    'alfalah insurance', 'pak qatar', 'mutual fund', 'al meezan', 'mcb arif habib', 'nbp funds',
    'ubl funds', 'hbl amc', 'faysal funds', 'lakson', 'nit', 'psx', 'akd', 'cdc', 'emi',
    'installment', 'credit card payment', 'credit card bill', 'finja', 'tez', 'muawin',
    'barwaqt', 'abhi', 'sarmaya', 'investment', 'markup', 'takaful', 'insurance premium',
    'policy premium', 'yield', 'kibor', 'forex', 'crypto', 'binance', 'okx', 'kucoin',
    'dividend', 'profit payout', 'fixed deposit', 'term deposit', 'shaheen insurance'
  ),
  Pets: kw(
    'veterinary', 'vet clinic', 'pet food', 'pet mart', 'pet store', 'pet shop', 'kennel',
    'pedigree', 'whiskas', 'royal canin', 'purina', 'paws', 'whiskers', 'aquarium',
    'pet grooming', 'cat litter', 'dog food', 'cat food', 'livestock', 'qurbani', 'sadqa bakra',
    'bakra'
  ),
  /** Catch-all for truly miscellaneous merchants only. */
  Other: kw(),
};

export const DEFAULT_TRANSFER_KEYWORDS: string[] = kw(
  'ibft', 'p2p', 'raast', 'transfer to', 'transfer from', 'sent to', 'received from', 'rtp',
  'fund transfer', 'funds transfer', 'a/c transfer', 'account transfer', 'send money',
  'fx transfer', 'western union', 'moneygram', 'remit', 'remittance', 'xoom', 'worldremit',
  'wire transfer', 'wiretransfer', 'payoneer transfer', 'swift', 'ibft-1', 'ibft-2', 'iban'
);

/** Strictly ATM / cash-out withdrawal cues (no 1Link/CDM/PayPak which occur on transfers & deposits). */
export const DEFAULT_ATM_KEYWORDS: string[] = kw(
  'atm', 'cash withdrawal', 'atm withdrawal', 'atm cash', '1link atm',
  'cheque cash', 'over the counter', 'otc withdrawal', 'agent withdrawal', 'jazzcash cash out',
  'easypaisa cash out', 'atm wdl', 'wdl', 'cash out', 'pos withdrawal', 'teller withdrawal'
);

/**
 * Hard-blocked keywords that are NEVER real executed financial transactions
 * (OTPs, auth codes, marketing promos, declined/failed alerts).
 * Avoids words that legitimately appear in real debit disclaimers ("unauthorized", "low balance", "cancelled").
 */
export const ALWAYS_BLOCKED_KEYWORDS: string[] = kw(
  'otp', 'one time password', 'one-time password', 'verification code', 'security code',
  'mpin', 'tpin', 'authenticate', 'login', 'logged in', 'sign in', 'sign-in', 'signed in',
  'forgot password', 'reset password', 'unblock', 'credential', 'biometrics',
  'fingerprint', 'face id', 'promo', 'promo code', 'promotion', 'promotional',
  '% off', 'flat off', 'flash sale', 'grab now', 'limited time', 'limited offer',
  'exclusive offer', 'special offer', 'discount offer', 'cashback offer', 'avail discount',
  'enjoy up to', 'get up to', 'win up to', 'lucky draw', 'chance to win', 'win big',
  'win prizes', 'you won', 'takes 60 seconds', 'card is live', 'activate your card',
  'order your card', 'refer and earn', 'invite friends', 'apply now', 'shop now',
  'system maintenance', 'scheduled downtime', 'rate us', 'survey', 'register now',
  'failed', 'unsuccessful', 'declined', 'rejected', 'could not be processed',
  'timed out', 'timeout', 'insufficient balance', 'insufficient funds'
);

/** UI order matching DEFAULT_CATEGORIES + capture-specific income labels. */
export const KEYWORD_CATEGORY_ORDER: KeywordCategory[] = [
  'Food',
  'Transport',
  'Bills',
  'Shopping',
  'Health',
  'Entertainment',
  'Salary',
  'Freelance',
  'Friends & family',
  'Education',
  'Charity',
  'Taxes & govt',
  'Finance',
  'Pets',
  'Other',
];
