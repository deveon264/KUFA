import { useState } from "react";
import {
  CategoryIcon,
  type CategoryIconSet,
} from "@workspace/category-icons-react";
import { cn } from "@/lib/utils";

interface Category {
  id: number;
  name: string;
  icon: string;
  iconSet: CategoryIconSet;
  listingsCount: number;
}

const SAMPLE_CATEGORIES: Category[] = [
  { id: 1, name: "Electronics", icon: "monitor", iconSet: "feather", listingsCount: 124 },
  { id: 2, name: "Vehicles", icon: "car-outline", iconSet: "mci", listingsCount: 87 },
  { id: 3, name: "Housing", icon: "home", iconSet: "feather", listingsCount: 42 },
  { id: 4, name: "Jobs", icon: "briefcase", iconSet: "feather", listingsCount: 36 },
  { id: 5, name: "Phones", icon: "smartphone", iconSet: "feather", listingsCount: 91 },
  { id: 6, name: "Smartwatches", icon: "watch", iconSet: "mci", listingsCount: 18 },
  { id: 7, name: "Food", icon: "silverware-fork-knife", iconSet: "mci", listingsCount: 22 },
  { id: 8, name: "Drinks", icon: "cup-outline", iconSet: "mci", listingsCount: 11 },
  { id: 9, name: "Furniture", icon: "sofa-outline", iconSet: "mci", listingsCount: 47 },
  { id: 10, name: "Clothing", icon: "tshirt-crew-outline", iconSet: "mci", listingsCount: 73 },
  { id: 11, name: "Shoes", icon: "shoe-formal", iconSet: "mci", listingsCount: 34 },
  { id: 12, name: "Accessories", icon: "necklace", iconSet: "mci", listingsCount: 19 },
  { id: 13, name: "Wigs", icon: "face-woman", iconSet: "mci", listingsCount: 12 },
  { id: 14, name: "Cosmetics", icon: "lipstick", iconSet: "mci", listingsCount: 28 },
  { id: 15, name: "Home Appliances", icon: "microwave", iconSet: "mci", listingsCount: 31 },
  { id: 16, name: "Services", icon: "tool", iconSet: "feather", listingsCount: 56 },
  { id: 17, name: "Gaming", icon: "gamepad-variant-outline", iconSet: "mci", listingsCount: 24 },
  { id: 18, name: "Fitness", icon: "dumbbell", iconSet: "mci", listingsCount: 15 },
  { id: 19, name: "Books", icon: "book-open-variant", iconSet: "mci", listingsCount: 21 },
  { id: 20, name: "Equipment", icon: "hammer-wrench", iconSet: "mci", listingsCount: 17 },
  { id: 21, name: "Kids Stuff", icon: "baby-carriage", iconSet: "mci", listingsCount: 14 },
  { id: 22, name: "Pets", icon: "paw", iconSet: "mci", listingsCount: 9 },
  { id: 23, name: "Livestock", icon: "cow", iconSet: "mci", listingsCount: 6 },
  { id: 24, name: "Plants", icon: "flower-outline", iconSet: "mci", listingsCount: 13 },
  { id: 25, name: "Art", icon: "palette", iconSet: "mci", listingsCount: 10 },
  { id: 26, name: "Other", icon: "package", iconSet: "feather", listingsCount: 5 },
];

interface CategoryGridProps {
  categories?: Category[];
}

export function CategoryGrid({ categories = SAMPLE_CATEGORIES }: CategoryGridProps) {
  const [selectedId, setSelectedId] = useState<number | undefined>(categories[0]?.id);

  return (
    <div className="bg-background min-h-screen p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div>
          <h2 className="text-foreground text-xl font-semibold">Browse categories</h2>
          <p className="text-muted-foreground text-sm">
            Web rendering of the same category list the mobile app uses, driven by the
            <code className="bg-muted mx-1 rounded px-1 py-0.5 text-xs">iconSet</code>
            field on each category.
          </p>
        </div>

        <div className="-mx-2 flex gap-3 overflow-x-auto px-2 pb-2">
          {categories.map((cat) => {
            const isSelected = selectedId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedId(cat.id)}
                className="flex min-w-[72px] flex-col items-center gap-1.5"
              >
                <div
                  className={cn(
                    "flex h-13 w-13 items-center justify-center rounded-2xl transition-colors",
                    isSelected
                      ? "bg-primary text-primary-foreground"
                      : "bg-accent text-accent-foreground",
                  )}
                  style={{ width: 52, height: 52 }}
                >
                  <CategoryIcon
                    iconSet={cat.iconSet}
                    name={cat.icon}
                    size={cat.iconSet === "mci" ? 24 : 22}
                    color="currentColor"
                  />
                </div>
                <span
                  className={cn(
                    "max-w-[72px] truncate text-center text-[11px] font-medium",
                    isSelected ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {cat.name}
                </span>
              </button>
            );
          })}
        </div>

        <div className="border-border bg-card text-card-foreground rounded-xl border p-6">
          <h3 className="text-base font-semibold">Full grid</h3>
          <p className="text-muted-foreground mb-4 text-sm">
            Same data, rendered as a grid for desktop layouts.
          </p>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="border-border flex flex-col items-center gap-2 rounded-xl border p-4"
              >
                <div className="bg-accent text-accent-foreground flex h-12 w-12 items-center justify-center rounded-xl">
                  <CategoryIcon
                    iconSet={cat.iconSet}
                    name={cat.icon}
                    size={24}
                    color="currentColor"
                  />
                </div>
                <span className="text-foreground text-center text-xs font-medium">
                  {cat.name}
                </span>
                <span className="text-muted-foreground text-[10px]">
                  {cat.listingsCount} listings
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default CategoryGrid;
