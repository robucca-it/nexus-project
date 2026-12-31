// Pengetahuan material bangunan dan interior yang lazim di Indonesia. Model gambar sering salah mengartikan nama lokal
// (mis. "bata roster" digambar sebagai bata biasa), jadi bentuknya ditulis di sini, bukan dikarang AI tiap kali.
// `form` = bentuk yang terlihat dari dekat, bahasa Inggris, tanpa warna bila warnanya bisa berbeda-beda.
// Menambah material = menambah satu baris. Tidak bergantung pada Next.js.

export type CatalogItem = { name: string; /** Nama lain yang dipakai tim. */ aka?: string; form: string };

export const MATERIAL_CATALOG = [
  // Dinding dan bukaan
  { name: "Bata roster", aka: "roster, breeze block, bata lubang angin", form: "ventilation breeze blocks stacked in a grid, each pierced by an open geometric cut-out with deep shadow" },
  { name: "Bata ekspos", aka: "bata merah, exposed brick", form: "fired clay bricks in running bond with recessed mortar joints" },
  { name: "Bata tempel", aka: "brick veneer", form: "thin flat brick slips in running bond with narrow mortar joints" },
  { name: "Beton ekspos", aka: "exposed concrete", form: "smooth cast concrete with small pinholes, tie holes and faint formwork lines" },
  { name: "Acian semen", aka: "semen ekspos, plaster aci, unfinished", form: "hand-troweled cement plaster with soft cloudy tonal variation" },
  { name: "Kamprot", aka: "semen kamprot, plester kasar", form: "rough splattered cement render with coarse raised texture" },
  { name: "Batu alam andesit", aka: "andesit", form: "dark grey volcanic andesite stone tiles with fine pores" },
  { name: "Batu candi", form: "near-black porous lava stone cladding in rectangular pieces" },
  { name: "Batu palimanan", aka: "paras jogja", form: "pale cream sandstone tiles with fine soft veining" },
  { name: "Batu templek", aka: "batu sirap", form: "stacked thin split-stone strips with rough uneven edges" },
  { name: "Batu kali", form: "irregular rounded river stones set in mortar" },
  { name: "Glass block", aka: "blok kaca", form: "square translucent glass blocks with wavy distortion and thin grout lines" },
  { name: "Kaca bening", form: "clear flat glass pane with a polished green-tinted edge" },
  { name: "Kaca fluted", aka: "kaca bergaris, reeded glass", form: "translucent glass with narrow vertical ribs" },
  { name: "Panel kayu kisi", aka: "kisi-kisi, wood slat, wall panel", form: "evenly spaced narrow vertical wooden slats over a dark backing" },
  { name: "GRC", aka: "krawangan, panel laser cut", form: "thin flat fibre-cement panel with a laser-cut repeating pattern" },
  // Lantai
  { name: "Tegel kunci", aka: "ubin motif, encaustic tile", form: "matte cement encaustic tiles with a repeating geometric or floral motif" },
  { name: "Teraso", aka: "terrazzo", form: "polished terrazzo with scattered irregular marble chips in a cement base" },
  { name: "Granit tile", aka: "homogeneous tile, HT", form: "large flat polished porcelain tiles with hairline grout joints" },
  { name: "Keramik subway", aka: "subway tile", form: "small glossy rectangular ceramic tiles in brick bond with thin grout" },
  { name: "Keramik herringbone", form: "narrow glazed ceramic tiles laid in a herringbone pattern" },
  { name: "Mozaik", aka: "mosaic", form: "tiny square mosaic tiles in a regular grid with visible grout" },
  { name: "Marmer", aka: "marble", form: "polished marble slab with natural flowing veins" },
  { name: "Parket", aka: "lantai kayu, engineered wood", form: "wooden floor boards with visible grain and tight joints" },
  { name: "Vinyl kayu", aka: "SPC, LVT", form: "wood-look vinyl planks with an even matte surface" },
  { name: "Paving block", aka: "conblock", form: "interlocking concrete pavers with sand-filled joints" },
  { name: "Koral sikat", aka: "batu sikat, pebble wash", form: "small smooth pebbles tightly embedded in cement, exposed surface" },
  { name: "Terakota", aka: "ubin tanah liat", form: "unglazed fired clay floor tiles with a slightly uneven matte surface" },
  // Kayu dan serat
  { name: "Kayu jati", aka: "teak", form: "golden to medium brown teak boards with straight dark grain lines" },
  { name: "Kayu ulin", aka: "ulin, bengkirai, decking", form: "dense dark brown ironwood deck boards with fine straight grain" },
  { name: "Kayu sungkai", form: "pale straw-colored wood with straight subtle grain" },
  { name: "Kayu pinus", aka: "jati belanda", form: "light yellow pine boards with visible round knots" },
  { name: "Kayu walnut", form: "deep chocolate brown walnut veneer with flowing grain" },
  { name: "Kayu oak", form: "light beige-brown oak veneer with open grain and fine flecks" },
  { name: "Multipleks", aka: "plywood", form: "plywood sheet with pale grain and visible layered edge" },
  { name: "HPL", aka: "laminate", form: "flat laminate sheet with a uniform factory finish" },
  { name: "Bambu", aka: "bamboo", form: "round bamboo poles set side by side with visible nodes" },
  { name: "Anyaman bambu", aka: "gedek, bilik", form: "flat split-bamboo strips woven in a diagonal twill pattern" },
  { name: "Rotan anyam", aka: "webbing, rattan cane", form: "natural rattan cane webbing with an open hexagonal weave" },
  { name: "Enceng gondok", aka: "water hyacinth", form: "thick braided water hyacinth fibre in a chunky weave" },
  // Atap
  { name: "Genteng tanah liat", aka: "genteng", form: "overlapping curved clay roof tiles in neat rows" },
  { name: "Atap sirap", aka: "sirap ulin", form: "overlapping thin weathered ironwood shingles" },
  { name: "Alang-alang", aka: "atap ijuk, thatch", form: "dense layered dry grass thatch" },
  { name: "Atap spandek", aka: "metal deck", form: "corrugated metal sheet with straight trapezoid ribs" },
  // Logam
  { name: "Besi hitam", aka: "hollow, black steel", form: "matte black powder-coated steel, flat and smooth" },
  { name: "Besi wiremesh", aka: "wiremesh", form: "welded steel wire grid with small square openings" },
  { name: "Expanded metal", form: "expanded steel mesh with diamond-shaped openings" },
  { name: "Kuningan", aka: "brass", form: "brushed brass with fine directional lines and a soft sheen" },
  { name: "Stainless", aka: "stainless steel", form: "brushed stainless steel with fine horizontal lines" },
  { name: "Tembaga", aka: "copper", form: "warm copper sheet with a softly aged surface" },
  { name: "Corten", aka: "besi karat", form: "weathering steel with a uniform orange-brown rust surface" },
  // Kain, kulit, cat
  { name: "Linen", form: "plain-woven linen fabric with visible slubs" },
  { name: "Katun kanvas", aka: "canvas", form: "sturdy flat canvas weave" },
  { name: "Bouclé", aka: "boucle", form: "looped nubby boucle fabric" },
  { name: "Beludru", aka: "velvet", form: "dense velvet with a soft directional sheen" },
  { name: "Kulit", aka: "leather", form: "full-grain leather with fine natural creases" },
  { name: "Tenun", aka: "tenun ikat, lurik", form: "handwoven Indonesian textile with visible threads and a traditional motif" },
  { name: "Batik", form: "Indonesian batik cotton with a hand-drawn wax-resist motif" },
  { name: "Karpet wol", aka: "karpet, rug", form: "thick wool carpet with a dense cut pile" },
  { name: "Cat dinding", aka: "cat tembok, paint", form: "flat swatch of one solid matte paint color, no texture" },
  { name: "Cat tekstur", aka: "limewash, stucco", form: "mineral limewash paint with soft brushed tonal movement" },
  { name: "Wallpaper", form: "flat wallpaper sheet with a clean repeating printed pattern" },
  // Permukaan meja
  { name: "Solid surface", aka: "corian, quartz", form: "smooth seamless engineered stone slab with fine even speckle" },
] as const satisfies readonly CatalogItem[];

export type CatalogName = (typeof MATERIAL_CATALOG)[number]["name"];
export const CATALOG_NAMES = MATERIAL_CATALOG.map((x) => x.name) as [CatalogName, ...CatalogName[]];

export const catalogForm = (name: string | null): string | null => MATERIAL_CATALOG.find((x) => x.name === name)?.form ?? null;

/** Katalog untuk dibaca Claude, satu material per baris. */
export const catalogText = (): string => MATERIAL_CATALOG.map((x: CatalogItem) => `- ${x.name}${x.aka ? ` (${x.aka})` : ""}: ${x.form}`).join("\n");
