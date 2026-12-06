export interface CatalogItem {
  id: number;
  name: string;
  category: string;
  unit: string;
  active?: boolean;
  image_url?: string | null;
}
