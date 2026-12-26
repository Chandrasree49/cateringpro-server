import "dotenv/config";
import { connectDatabase, disconnectDatabase } from "../config/db";
import { Category } from "../models/Category";
import { Package } from "../models/Package";
import { User } from "../models/User";
import { slugify } from "../utils/slugify";

const SEED_CATEGORIES = [
  {
    name: "Wedding Catering",
    description:
      "Grand multi-course wedding banquets featuring traditional biryanis, live stations, artisanal desserts, and white-glove service.",
    image:
      "https://images.unsplash.com/photo-1519225421980-715cb0215aed?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Corporate Catering",
    description:
      "Punctual executive buffets, conference lunchboxes, and networking platter spreads tailored for modern teams and summits.",
    image:
      "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Birthday Party Catering",
    description:
      "Crowd-pleasing gourmet menus with finger foods, sliders, signature mains, and celebratory sweet tables for all ages.",
    image:
      "https://images.unsplash.com/photo-1464349095431-e9a21285b5f3?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Outdoor Event Catering",
    description:
      "Live BBQ grills, garden picnic setups, and open-air buffet displays crafted for lawns, rooftops, and destination venues.",
    image:
      "https://images.unsplash.com/photo-1529543544282-ea669407fca3?auto=format&fit=crop&w=1200&q=80",
  },
  {
    name: "Family Gathering Catering",
    description:
      "Warm homestyle feasts, anniversary dinners, and festive platters designed to bring generations together around the table.",
    image:
      "https://images.unsplash.com/photo-1547573854-74d2a71d0826?auto=format&fit=crop&w=1200&q=80",
  },
];

const SEED_MANAGERS = [
  {
    name: "Nafisa Rahman",
    email: "nafisa@royalfeast.demo",
    businessName: "Royal Feast Atelier",
    businessDescription:
      "Bespoke Dhaka wedding and heritage banquet specialists crafting slow-cooked royal dishes since 2016.",
    businessAddress: "House 14, Road 11, Banani, Dhaka",
    businessPhone: "+880 1711-000101",
    businessImage:
      "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=1000&q=80",
    image:
      "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=400&q=80",
  },
  {
    name: "Tanvir Hossain",
    email: "tanvir@saffrontable.demo",
    businessName: "Saffron Table Collective",
    businessDescription:
      "Contemporary corporate and rooftop catering focused on seasonal ingredients, live grills, and plated elegance.",
    businessAddress: "Gulshan Avenue, Gulshan 2, Dhaka",
    businessPhone: "+880 1711-000202",
    businessImage:
      "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?auto=format&fit=crop&w=1000&q=80",
    image:
      "https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=400&q=80",
  },
];

async function runSeed() {
  await connectDatabase();

  console.log("Seeding categories...");
  const categoryMap = new Map<string, string>();
  for (const cat of SEED_CATEGORIES) {
    const slug = slugify(cat.name);
    const doc = await Category.findOneAndUpdate(
      { slug },
      { $setOnInsert: { ...cat, slug, isActive: true } },
      { upsert: true, new: true },
    );
    categoryMap.set(cat.name, String(doc._id));
  }

  console.log("Seeding demo catering managers...");
  const managerDocs = [];
  for (const mgr of SEED_MANAGERS) {
    const doc = await User.findOneAndUpdate(
      { email: mgr.email },
      {
        $setOnInsert: {
          ...mgr,
          emailVerified: true,
          role: "manager",
          isActive: true,
        },
      },
      { upsert: true, new: true },
    );
    managerDocs.push(doc);
  }

  const [royalFeast, saffronTable] = managerDocs;

  const seedPackages = [
    {
      managerId: royalFeast._id,
      name: "Royal Nawab Wedding Banquet",
      description:
        "Our signature grand wedding feast celebrating classic Mughlai heritage. Slow-cooked saffron kacchi biryani, tender beef rezala, saffron borhani, and decadent pistachio shahi tukra served by trained banquet stewards.",
      categoryId: categoryMap.get("Wedding Catering")!,
      images: [
        "https://images.unsplash.com/photo-1519225421980-715cb0215aed?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=1200&q=80",
      ],
      pricePerPerson: 950,
      minGuests: 100,
      additionalInfo: "Includes chafing dishes, uniformed serving staff, and dessert garnish station.",
      isFeatured: true,
      ratingAverage: 4.9,
      ratingCount: 18,
      menuItems: [
        {
          name: "Mutton Shahi Kacchi Biryani",
          description: "Aged basmati rice slow-steamed with tender mutton, saffron, and potatoes.",
          foodCategory: "Main Course",
          image: "https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=600&q=80",
        },
        {
          name: "Chicken Roast (Deshi Ghee)",
          description: "Aromatic quarter chicken braised in yogurt, fried onion, and mild spices.",
          foodCategory: "Main Course",
          image: "https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=600&q=80",
        },
        {
          name: "Shahi Jali Kebab",
          description: "Spiced minced beef patties dipped in egg wash and crisp-fried golden.",
          foodCategory: "Appetizer",
        },
        {
          name: "Classic Borhani",
          description: "Chilled spiced yogurt drink infused with fresh mint, coriander, and rock salt.",
          foodCategory: "Beverage",
        },
        {
          name: "Pistachio Shahi Tukra",
          description: "Cardamom-scented saffron milk toast crowned with toasted pistachios and rose petals.",
          foodCategory: "Dessert",
        },
      ],
    },
    {
      managerId: saffronTable._id,
      name: "Executive Summit Buffet",
      description:
        "Crisp, energizing corporate lunch spread designed for conferences, board meetings, and tech summits. Balanced proteins, vibrant salads, and artisanal coffee service that keeps your team sharp.",
      categoryId: categoryMap.get("Corporate Catering")!,
      images: [
        "https://images.unsplash.com/photo-1555244162-803834f70033?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?auto=format&fit=crop&w=1200&q=80",
      ],
      pricePerPerson: 650,
      minGuests: 30,
      additionalInfo: "Delivered in temperature-controlled warmers with compostable or porcelain tableware options.",
      isFeatured: true,
      ratingAverage: 4.8,
      ratingCount: 14,
      menuItems: [
        {
          name: "Herb Grilled Chicken Breast",
          description: "Citrus-marinated grilled chicken served with roasted garlic jus.",
          foodCategory: "Main Course",
        },
        {
          name: "Saffron Vegetable Pilaf",
          description: "Fluffy basmati pilaf tossed with seasonal sweet peas, carrots, and herbs.",
          foodCategory: "Main Course",
        },
        {
          name: "Mediterranean Quinoa Salad",
          description: "Cucumber, cherry tomato, olives, feta, and lemon-oregano vinaigrette.",
          foodCategory: "Appetizer",
        },
        {
          name: "Dark Chocolate Brownie Bites",
          description: "Rich fudge squares finished with sea salt flakes.",
          foodCategory: "Dessert",
        },
        {
          name: "Cold Brew Mint Lemonade",
          description: "Refreshing house-pressed citrus cooler.",
          foodCategory: "Beverage",
        },
      ],
    },
    {
      managerId: saffronTable._id,
      name: "Celebration Birthday Social",
      description:
        "Vibrant, easy-to-mingle birthday package tailored for milestone parties and rooftop gatherings. Packed with crispy bites, crowd-favorite pasta, grilled mains, and mini dessert cups.",
      categoryId: categoryMap.get("Birthday Party Catering")!,
      images: [
        "https://images.unsplash.com/photo-1464349095431-e9a21285b5f3?auto=format&fit=crop&w=1200&q=80",
      ],
      pricePerPerson: 480,
      minGuests: 40,
      additionalInfo: "Fits neatly within a 40,000 BDT budget for up to 80 guests!",
      isFeatured: true,
      ratingAverage: 4.7,
      ratingCount: 22,
      menuItems: [
        {
          name: "Crispy Peri-Peri Chicken Wings",
          description: "Tossed in house smoky citrus glaze with ranch dip.",
          foodCategory: "Appetizer",
        },
        {
          name: "Creamy Smoked Alfredo Pasta",
          description: "Penne baked with parmesan cream, garlic mushrooms, and grilled chicken.",
          foodCategory: "Main Course",
        },
        {
          name: "Egg Fried Rice & Chili Chicken",
          description: "Classic wok-tossed favorite with bell peppers and scallions.",
          foodCategory: "Main Course",
        },
        {
          name: "Vanilla Berry Panna Cotta",
          description: "Silky chilled cream cups topped with strawberry compote.",
          foodCategory: "Dessert",
        },
        {
          name: "Sparkling Peach Iced Tea",
          description: "Chilled brewed black tea with sweet peach syrup.",
          foodCategory: "Beverage",
        },
      ],
    },
    {
      managerId: saffronTable._id,
      name: "Garden BBQ & Grill Soirée",
      description:
        "Open-air charcoal grilling experience featuring live kebabs, smokehouse chicken, warm garlic naan, and refreshing coolers — built for winter evenings, lawns, and rooftop celebrations.",
      categoryId: categoryMap.get("Outdoor Event Catering")!,
      images: [
        "https://images.unsplash.com/photo-1529543544282-ea669407fca3?auto=format&fit=crop&w=1200&q=80",
      ],
      pricePerPerson: 780,
      minGuests: 50,
      additionalInfo: "Includes live grill station setup and 2 dedicated grill chefs on-site.",
      isFeatured: true,
      ratingAverage: 4.9,
      ratingCount: 11,
      menuItems: [
        {
          name: "Charcoal Beef Seekh Kebab",
          description: "Juicy hand-skewered spiced beef kebabs grilled over hardwood charcoal.",
          foodCategory: "Main Course",
        },
        {
          name: "Smoked Tandoori Chicken",
          description: "Overnight yogurt-marinated chicken roasted to smoky perfection.",
          foodCategory: "Main Course",
        },
        {
          name: "Butter Garlic Naan",
          description: "Soft flatbread brushed with roasted garlic herb butter.",
          foodCategory: "Side Dish",
        },
        {
          name: "Grilled Corn & Herb Salad",
          description: "Charred sweet corn tossed with lime, cilantro, and mild chili.",
          foodCategory: "Appetizer",
        },
        {
          name: "Mango Mint Mojito",
          description: "Bright non-alcoholic tropical refresher.",
          foodCategory: "Beverage",
        },
      ],
    },
    {
      managerId: royalFeast._id,
      name: "Heritage Family Dawat",
      description:
        "Comforting celebratory feast inspired by cherished family dawats. Polao, tender beef bhuna, roasted chicken, fresh salad, and traditional firni served generously.",
      categoryId: categoryMap.get("Family Gathering Catering")!,
      images: [
        "https://images.unsplash.com/photo-1547573854-74d2a71d0826?auto=format&fit=crop&w=1200&q=80",
      ],
      pricePerPerson: 520,
      minGuests: 25,
      additionalInfo: "Ideal for anniversaries, housewarmings, and intimate weekend gatherings.",
      isFeatured: true,
      ratingAverage: 4.8,
      ratingCount: 16,
      menuItems: [
        {
          name: "Chinigura Morog Polao",
          description: "Fragrant short-grain rice cooked with tender spiced chicken and ghee.",
          foodCategory: "Main Course",
        },
        {
          name: "Old Dhaka Beef Kala Bhuna",
          description: "Slow-braised dark spiced beef simmered with roasted whole spices.",
          foodCategory: "Main Course",
        },
        {
          name: "Crispy Begun Bhaja",
          description: "Golden spiced eggplant slices.",
          foodCategory: "Side Dish",
        },
        {
          name: "Saffron Rice Firni",
          description: "Creamy earthen-pot style chilled sweet pudding.",
          foodCategory: "Dessert",
        },
      ],
    },
    {
      managerId: royalFeast._id,
      name: "Intimate Corporate Brunch",
      description:
        "Artisanal morning spread for workshops, client pitches, and team celebrations featuring savory wraps, fresh pastries, fruit bowls, and hot masala chai.",
      categoryId: categoryMap.get("Corporate Catering")!,
      images: [
        "https://images.unsplash.com/photo-1533089860892-a7c6f0a88666?auto=format&fit=crop&w=1200&q=80",
      ],
      pricePerPerson: 390,
      minGuests: 20,
      additionalInfo: "Setup completed 30 minutes prior to event start time.",
      isFeatured: true,
      ratingAverage: 4.6,
      ratingCount: 9,
      menuItems: [
        {
          name: "Smoked Chicken Club Wraps",
          description: "Grilled tortilla wraps with herb chicken, cheddar, and crisp greens.",
          foodCategory: "Main Course",
        },
        {
          name: "Butter Croissants & Jam",
          description: "Flaky bakery croissants paired with house berry preserve.",
          foodCategory: "Appetizer",
        },
        {
          name: "Seasonal Fruit Platter",
          description: "Freshly sliced melon, pineapple, grapes, and citrus.",
          foodCategory: "Dessert",
        },
        {
          name: "Cardamom Masala Chai",
          description: "Freshly brewed spiced milk tea served in insulated dispensers.",
          foodCategory: "Beverage",
        },
      ],
    },
  ];

  console.log("Seeding sample catering packages...");
  for (const pkg of seedPackages) {
    await Package.findOneAndUpdate(
      { name: pkg.name },
      { $setOnInsert: { ...pkg, isAvailable: true, isVisible: true, isArchived: false } },
      { upsert: true, new: true },
    );
  }

  // Promote ADMIN_EMAIL if configured and user has already registered via BetterAuth
  if (process.env.ADMIN_EMAIL) {
    const adminUser = await User.findOneAndUpdate(
      { email: process.env.ADMIN_EMAIL.toLowerCase() },
      { $set: { role: "admin", isActive: true } },
      { new: true },
    );
    if (adminUser) {
      console.log(`Promoted ${adminUser.email} to admin role.`);
    } else {
      console.log(
        `Note: ${process.env.ADMIN_EMAIL} is not registered yet. Register via /register first, then re-run npm run seed (or promote manually in MongoDB).`,
      );
    }
  }

  console.log("Seed completed successfully!");
  await disconnectDatabase();
}

runSeed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
