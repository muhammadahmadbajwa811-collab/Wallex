/** Default SMS/notification keyword bank for category inference.
 * Aligned with bank-notification feature PDF categories.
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
    'layersbake shop', 'kitchen cuisine', 'masoom', 'baba bakers', 'pie in the sky', 'hobnob',
    'kababjees', 'pizza max', 'california pizza', 'yasir broast', 'al nakhal', 'student biryani',
    'naseeb biryani', 'wimpy', 'ginsoy', 'novu', 'bamboo union', 'the wok', 'mandarin kitchen',
    'arcadian', 'cafe aylanto', 'by the way', 'costa coffee', 'hajibbq', 'madni', 'shinwari',
    'afridi', 'namak mandi', 'taj mahal', 'deans', 'bismillah', 'mashallah', 'restaurant',
    'dhaba', 'tea', 'chaiiwala', 'chotu chaiwala', 'quetta tea', 'chai khana', 'burger lab',
    'roasters', 'smash burger', 'the daily', 'oishi', 'fuji', 'suki sushi', 'mirchi', 'tabaq',
    'lasania', 'ziafat', 'covo', 'marco polo', 'zhou', 'x2', 'englishteahouse', 'chaat',
    'gol gappa', 'pan shop', 'khokha', 'tandoor', 'halwa puri', 'siraiki', 'food street',
    'gawalmandi', 'hussainabad', 'boat basin', 'clifton', 'mm alam', 'food court', 'cafe zouk',
    'pompei', 'okara', 'burger', 'pizza', 'shawarma', 'karahi', 'handi', 'bbq', 'tikka',
    'malai boti', 'roll paratha', 'kulfi', 'falooda', 'metro cash', 'carrefour', 'hyperstar',
    'imtiaz', 'al fatah', 'csd', 'chase up', 'chase value', 'qne', 'pandamart', 'krave mart',
    'naheed', 'farid', 'greenvalley', 'shaheen grocer', 'grocerapp', 'grocers', 'supermarket',
    'superstore', 'minimart', 'mart', 'bachat bazar', 'kisan', 'vegetable', 'sabroso', 'k&ns',
    'sufi', 'dawn bread', 'olpers', 'nestle', 'bakery', 'meat one', 'zenith', 'pk meat', 'dmart',
    'daraz dmart', 'timemedicos', 'utility store', 'swt', 'agha', 'victoria', 'eesa',
    'bismillah mart', 'farmer', 'wateen', 'cashand carry', 'save mart', 'sb store', 'hkb',
    'springs', 'rainbow cash', 'd watson', 'bin hashim', 'shaheenchemist', 'ashiq', 'asif',
    'taha', 'general store', 'provision', 'ration', 'chawal', 'bazar', 'sabzimandi', 'kiryana',
    'khyber', 'madina', 'makkah store', 'hassan store', 'meatshop', 'butcher', 'poultry',
    'fishmarket', 'bismillah grocery', 'alfatah', 'alfatah local', 'jalalsons', 'd-mart',
    'asani', 'day fresh', 'premas', 'anhar', 'shakarganj', 'rooh afza', 'jam e shirin', 'tapal',
    'lipton', 'spices', 'shan', 'national foods', 'meezan oil', 'dalda', 'sufi oil', 'eva oil',
    'canolive', 'dal', 'masoor', 'guard rice', 'falak', 'sugar mill', 'biscuit', 'ebm',
    'english biscuit', 'peek freans', 'gala', 'super crisp', 'lays', 'kurkure', 'nimco'
  ),
  Transport: kw(
    'pso', 'shell', 'total parco', 'attock', 'hascol', 'byco', 'go petrol', 'cnergyico',
    'macgas', 'admore', 'beenergy', 'pumas', 'gas station', 'fuel station', 'petrol pump', 'cng',
    'diesel', 'h-octane', 'v-power', 'excellium', 'altron', 'lubes', 'lubricant', 'engine oil',
    'caltex', 'havoline', 'zic', 'liquimoly', 'aisin', 'suzuki motors', 'honda center',
    'toyota motors', 'kia motors', 'hyundai', 'changan', 'haval', 'mg motors', 'peugeot',
    'autoworkshop', 'general tyre', 'panther', 'wheel balancing', 'alignment', 'car wash',
    'detailing', 'servicestation', 'meclube', 'filter', 'battery', 'ags', 'exide', 'osaka',
    'phoenix', 'auto store', 'autostore', 'pakwheels', 'sehgal motors', 'mechanic', 'denting',
    'painting', 'toll plaza', 'm-tag', 'mtag', 'fwo', 'naha', 'motorway', 'parking',
    'car accessories', 'seat cover', 'alloy rim', 'helmet', 'yamaha', 'honda motorcycle',
    'united', 'super star', 'chery', 'proton', 'dfsk', 'audi', 'bmw', 'mercedes', 'shahnawaz',
    'dewan', 'autoglass', 'car spa', 'uber', 'careem', 'indrive', 'yango', 'bykea', 'swvl',
    'airlink', 'daewoo', 'faisal movers', 'bilal travel', 'niazi express', 'skyways',
    'q connect', 'road master', 'railway', 'pak railway', 'pia', 'air blue', 'serene air',
    'air sial', 'flyjinnah', 'saudia', 'emirates', 'qatar airways', 'etihad', 'thai airways',
    'turkish', 'salam air', 'flydubai', 'booking.com', 'agoda', 'airbnb', 'sastaticket',
    'bookme', 'pkuses', 'qatar', 'resort', 'pearlcontinental', 'pc hotel', 'marriott', 'serena',
    'ramada', 'avenidas', 'nishat', 'holiday inn', 'flight', 'ticket', 'bus', 'rent a car',
    'cab', 'chauffeur', 'rickshaw', 'metro bus', 'orange line', 'green line', 'brt', 'speedo',
    'zool', 'rent-a-car', 'avis', 'hertz', 'sixt', 'europcar', 'limo', 'transport', 'logistics',
    'tcs', 'dhl', 'leopard', 'm&p', 'trax', 'blue ex', 'courier', 'packer', 'baggage'
  ),
  Bills: kw(
    'lesco', 'kelectric', 'k-electric', 'mepco', 'gepco', 'fesco', 'iesco', 'hesco', 'qesco',
    'pesco', 'sepco', 'ptcl', 'nayatel', 'stormfiber', 'transworld', 'cybernet', 'optix',
    'wi-tribe', 'ssgc', 'sngpl', 'gas bill', 'wapda', 'electricity bill', 'waterbill', 'wasa',
    'kwsb', 'cda', 'lda', 'rda', 'dha', 'bahria town', 'cantonment', 'ccb', 'walton', 'utility',
    'bill payment', 'suigas', 'sui northern', 'sui southern', 'cbk', 'pindi board', 'wsssc',
    'cbh', 'telecard', 'supernet', 'ntc', 'connect', 'fiberlink', 'brain net', 'invoice',
    'municipal', 'solid waste', 'lmdc', 'albariq', 'jazz', 'zong', 'telenor', 'ufone', 'onic',
    'warid', 'ssco', 'package', 'bundle', 'easyload', 'super card', 'jazzcashload',
    'easypaisa load', 'scratch card', 'data bundle', 'mobile broadband', 'zong 4g', 'jazz wifi',
    'mbb', 'charji', 'evo', 'zong mbb', 'telenor 4g', 'ufone 4g', 'post pay', 'postpaid',
    'prepaid', 'sim', 'telecom', 'recharge', 'telco', 'airtime', 'top-up', 'jazz load',
    'zong load', 'ufone load', 'telenor load', 'easy pisa load', 'franchise', 'cellular', 'rent',
    'landlord', 'tenant', 'lease', 'estate', 'agency', 'zameen', 'graana', 'ilaan', 'property',
    'broker', 'maintenance', 'society', 'bahria', 'kda', 'wapda town', 'plumber', 'electrician',
    'carpenter', 'paint', 'berger', 'master', 'nelson', 'brighto', 'dulux', 'hardware',
    'sanitary', 'marble', 'furniture', 'interwood', 'curtain', 'rug', 'carpet', 'decor',
    'kitchen', 'ikea', 'bed', 'mattress', 'diamond supreme', 'master molty', 'construction',
    'cement', 'maple leaf', 'bestway', 'fauji', 'lucky cement', 'rebar', 'amreli', 'mughal',
    'ittefaq', 'gravel', 'architect', 'map', 'drawing', 'real estate', 'dealer', 'commitee',
    'bisi'
  ),
  Shopping: kw(
    'daraz', 'aliexpress', 'amazon', 'elo', 'export left overs', 'khaadi', 'sapphire',
    'gul ahmed', 'ideas', 'j.', 'junaidjamshed', 'sana safinaz', 'nishat linen', 'alkaram',
    'asim jofa', 'maria b', 'ethnic', 'generation', 'outfitters', 'breakout', 'ecs', 'ndure',
    'bata', 'service', 'stylo', 'borjan', 'hush puppies', 'adidas', 'nike', 'puma', 'reebok',
    'levi', 'dockers', 'mango', 'zara', 'miniso', 'mumuso', 'lenda', 'warda', 'keyseria',
    'chinyere', 'bareeze', 'chenone', 'habitt', 'dawlance', 'haier', 'pel', 'orient',
    'changhong', 'samsung', 'apple', 'huawei', 'oppo', 'vivo', 'tecno', 'infinix', 'xiaomi',
    'mi store', 'telemart', 'shophive', 'homehopping', 'ishopping', 'vmart', 'czone', 'rebel',
    'galaxy', 'hafeez center', 'emporium', 'packages mall', 'dolmen', 'lucky one', 'centaurus',
    'safa gold', 'giga mall', 'i-8 markaz', 'tariq road', 'liberty', 'anarkali', 'jewelry',
    'ary', 'damas', 'patiala', 'tesoro', 'bag', 'luggage', 'toy', 'bachaa party', 'hopscotch',
    'minnie minors', 'pepperland', 'kiddy', 'limelight', 'beechtree', 'eeden', 'zelbury',
    'kayseria', 'edenrobe', 'monark', 'royal tag', 'charcoal', 'diner', 'uniworth',
    'cambridge shop', 'shirt & tie', 'h&m', 'almirah', 'shariq', 'boutique', 'tailor',
    'stitching', 'fabric', 'electronics', 'gadget', 'computer', 'laptop', 'mobile accessory',
    'salon', 'spa', 'parlor', 'barber', 'haircut', 'massage', 'facial', 'makeup', 'kashees',
    'depoile', 'sabs', 'tariq amin', 'nabila', 'nabilas', 'aliya tipu', 'tony and guy',
    'essensuals', 'gym', 'fitness', 'shapes', 'structure', 'oxygen', 'aimfit', 'fittech',
    'workout', 'yoga', 'zumba', 'crossfit', 'supplements', 'protein', 'jacked nutrition',
    'bodybuild', 'perfumania', 'j. fragrances', 'sephora', 'body shop', 'bath and body',
    'loreal', 'garnier', 'nivea', 'sunsilk', 'pantene', 'shampoo', 'cosmetics', 'mac', 'huda',
    'riwaj', 'rivaj', 'medora', 'perfume', 'attar', 'ittar', 'trimmer', 'shaver', 'braun',
    'philips', 'beauty', 'aesthetic', 'laser hair', 'botox', 'filler', 'polish', 'wax', 'thread'
  ),
  Health: kw(
    'shifa', 'aga khan', 'aku', 'liaquat national', 'ziauddin', 'south city', 'patel', 'tabba',
    'shaukat khanum', 'skmch', 'indus hospital', 'chughtai', 'alnoor', 'citilab', 'shalamar',
    'fatima memorial', 'doctors hospital', 'hameedlatif', 'farooq', 'ihc', 'maroof',
    'quaid e azam', 'pims', 'polyclinic', 'pharmacy', 'chemist', 'shaheen chemist', 'dvago',
    'fazal din', 'servaid', 'clinix', 'sehat', 'dawai', 'medipak', 'getz', 'gsk', 'abbott',
    'sanofi', 'pfizer', 'doctor', 'clinic', 'dentist', 'ortho', 'derma', 'physio', 'ultrasound',
    'x-ray', 'mri', 'blood test', 'lab test', 'optician', 'eye care', 'laser', 'glasses',
    'agha khan lab', 'chughtai lab', 'alnoor lab', 'hospital', 'medical', 'dr', 'poly clinic',
    'carepharmacy', 'mahmood pharmacy', 'health', 'wellness', 'panadol', 'surgimed',
    'national hospital', 'mhl', 'jinnahhospital', 'ganga ram', 'bb hospital', 'holy family',
    'dhq', 'thq', 'dispensary', 'homeopathy', 'tibb', 'hakeem', 'dental', 'eyecare', 'vision',
    'hearing'
  ),
  Entertainment: kw(
    'subscription', 'subscriptions', 'subscribed', 'auto renew', 'auto-renew', 'netflix',
    'spotify', 'youtube premium', 'amazon prime', 'disney+', 'icflix', 'tapmad', 'starzplay',
    'osn', 'sony liv', 'xbox', 'playstation', 'steam', 'epic games', 'blizzard', 'pubg',
    'free fire', 'roblox', 'itunes', 'google play', 'tinder', 'bumble', 'muzmatch',
    'salaam swipe', 'cinema', 'cinepax', 'nueplex', 'universal', 'jfc', 'waha', 'bouncer',
    'joyland', 'sindbad', 'super space', 'winterland', 'onederland', 'fun city', 'playland',
    'ticketwala', 'bookitnow', 'mela', 'concert', 'festival', 'exhibition', 'museo', 'museum',
    'zoo', 'safari', 'ayub park', 'lake view', 'port grand', 'go kart', 'bowling', 'snooker',
    'billiard', 'gaming zone', 'vr', 'arcade', 'trampoline', 'magic', 'theatre', 'alhamra',
    'pnc', 'arts council', 'lok virsa'
  ),
  Salary: kw(
    'salary', 'payroll', 'wage', 'stipend', 'pension', 'allowance', 'bonus', 'compensation',
    'remuneration', 'hra', 'ta da', 'gratuity', 'provident fund', 'pf', 'eobi', 'payslip',
    'salary credit', 'salary deposited'
  ),
  Freelance: kw(
    'upwork', 'fiverr', 'payoneer', 'freelancer.com', 'toptal', 'guru', 'peopleperhour', 'deel',
    'remote.com', 'transferwise', 'paypal', 'stripe', '2checkout', 'paddle', 'amazon kdp',
    'adsense', 'google dublin', 'appleireland', 'facebook ads', 'youtube', 'tiktok', 'kwai',
    'patreon', 'substack', 'shopify', 'teespring', 'envato', 'clickbank', 'cj affiliate',
    'impact', 'shareasale', 'upstack', 'crossover', 'awwwards', 'dribbble', 'behance',
    'redbubble', 'commission', 'affiliate', 'cashback', 'cashback reward', 'earning', 'revenue'
  ),
  'Friends & family': kw(
    'family', 'friends', 'gift from', 'gift to', 'pocket money', 'from mom', 'from dad',
    'from brother', 'from sister', 'from wife', 'from husband', 'personal transfer'
  ),
  Education: kw(
    'school', 'college', 'university', 'lums', 'nust', 'giki', 'pieas', 'nu', 'pu', 'uet', 'ned',
    'uok', 'comsats', 'air university', 'iqra', 'szabist', 'lse', 'nca', 'roots',
    'beaconhouse', 'city school', 'lgs', 'lacas', 'kgs', 'froebels', 'headstart', 'choueifat',
    'dps', 'aps', 'army public', 'educator', 'dar e arqam', 'smart school', 'tuition',
    'kips', 'pg', 'academy', 'coursera', 'udemy', 'edx', 'skillshare', 'fee', 'tuition fee',
    'semester fee', 'admission', 'books', 'stationery', 'paramount', 'ferozsons', 'readings',
    'liberty books', 'oxford', 'cambridge', 'book store', 'uniform', 'qalam', 'pencil', 'pen',
    'marker', 'hec', 'scholarship', 'fpsc', 'ppsc', 'entrytest', 'mdcat', 'ecat', 'gat', 'gre',
    'toefl', 'ielts', 'british council', 'aeo', 'language'
  ),
  Charity: kw(
    'edhi', 'chhipa', 'saylani', 'jdc', 'alkhidmat', 'tcf', 'the citizens foundation',
    'shaukat khanum donation', 'indushospital donation', 'transparent hands', 'akhuwat', 'rizq',
    'zindigi trust', 'siut', 'care foundation', 'hidaya', 'al-mustafa', 'zakat', 'sadqa',
    'fitrana', 'fidiya', 'chanda', 'donation', 'charity', 'welfare', 'foundation', 'mosque',
    'masjid', 'madrasa', 'yateem khana', 'orphanage', 'relief', 'flood', 'ehsaas',
    'bait ul maal', 'al-huda', 'dawateislami', 'minhaj', 'shifa foundation', 'aurat', 'amnest',
    'unicef', 'wwf', 'red crescent'
  ),
  'Taxes & govt': kw(
    'fbr', 'srbs', 'pra', 'kpra', 'srb', 'fbr tax', 'income tax', 'sales tax', 'atl',
    'e-challan', 'traffic police', 'ctp', 'nhmp', 'nadra', 'passport fee', 'domicile', 'secp',
    'weboc', 'pswe', 'customs', 'excise', 'token tax', 'vehicle registration', 'transfer fee',
    'arms license', 'driving license', 'cda tax', 'kda tax', 'withholding', 'wht', 'e-sahulat',
    'stamppaper', 'lawyer fee', 'challan', 'penalty', 'traffic', 'pta', 'dirbs'
  ),
  Finance: kw(
    'jubilee', 'efu', 'adamjee', 'tpl', 'askari life', 'state life', 'igi', 'alfalah insurance',
    'pak qatar', 'tracking', 'mutual fund', 'al meezan', 'mcb arif habib', 'nbp funds',
    'ubl funds', 'hbl amc', 'faysal funds', 'lakson', 'nit', 'psx', 'akd', 'cdc', 'emi',
    'installment', 'credit card payment', 'finja', 'tez', 'muawin', 'barwaqt', 'advance',
    'abhi', 'sarmaya', 'investment', 'markup', 'takaful', 'premium', 'policy', 'payout',
    'yield', 'margin', 'kibor', 'forex', 'crypto', 'binance', 'okx', 'kucoin', 'div',
    'dividend', 'profit', 'return', 'deposit', 'credit', 'shaheen insurance'
  ),
  Pets: kw(
    'vet', 'veterinary', 'pet', 'dog', 'cat', 'animal', 'paws', 'claws', 'whiskers', 'meow',
    'pedigree', 'whiskas', 'royal canin', 'purina', 'nutri', 'pet food', 'birds', 'fish',
    'aquarium', 'pet mart', 'pet store', 'kennel', 'grooming', 'litter', 'leash', 'collar',
    'parrot', 'macaw', 'livestock', 'cattle', 'cow', 'goat', 'bakra', 'qurbani', 'sadqa bakra'
  ),
  /** Catch-all for truly miscellaneous merchants only. */
  Other: kw(),
};

export const DEFAULT_TRANSFER_KEYWORDS: string[] = kw(
  'ibft', 'p2p', 'raast', 'transfer to', 'transfer from', 'sent to', 'received from', 'rtp',
  'fund transfer', 'a/c transfer', 'send money', 'fx transfer', 'western union', 'moneygram',
  'remit', 'remittance', 'xoom', 'worldremit', 'wiretransfer', 'payoneer transfer', 'swift',
  'ibft-1', 'ibft-2', 'iban'
);

export const DEFAULT_ATM_KEYWORDS: string[] = kw(
  'atm', 'cash withdrawal', 'withdraw', 'atm cash', '1link', 'mnet', 'paypak', 'checque cash',
  'over the counter', 'otc withdrawal', 'agent withdrawal', 'jazzcash cash',
  'easypaisa cash out', 'atm wdl', 'wdl', 'cash out', 'pos withdrawal', 'branch', 'teller',
  'cheque', 'clearing', 'cdm', 'deposit machine'
);

export const ALWAYS_BLOCKED_KEYWORDS: string[] = kw(
  'otp', 'one time password', 'verification code', 'security code', 'authenticate', 'login',
  'logged in', 'sign in', 'sign-in', 'unauthorized', 'forgot password', 'unblock', 'credential',
  'biometrics', 'fingerprint', 'facial', 'promo', 'promotion', 'discount', '% off', 'flat off',
  'flash sale', 'voucher', 'grab now', 'limited time', 'exclusive offer', 'lucky draw', 'win',
  'won', 'reward points', 'system maintenance', 'scheduled downtime', 'feedback', 'rate us',
  'survey', 'clickhere', 'register', 'registered', 'failed', 'unsuccessful', 'declined',
  'could not be processed', 'cancelled', 'timed', 'insufficient balance', 'insufficient funds'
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
