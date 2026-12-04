import type { NewProduct, NewProductExternalId } from "./db.types";

export const PRODUCT_ROWS: NewProduct[] = [
  { slug: "neck_cream", displayName: "Neck Cream" },
  { slug: "belly_cream", displayName: "Belly Cream" },
  { slug: "arm_cream", displayName: "Arm Cream" },
  { slug: "eye_gel", displayName: "Eye Gel" },
  { slug: "neck_2_pack", displayName: "Neck 2 Pack" },
  { slug: "sculpting_duo", displayName: "Sculpting Duo" },
  { slug: "butt_cream", displayName: "Butt Cream" },
  { slug: "antiwrinkle_cream", displayName: "Anti-Wrinkle Cream" },
  { slug: "confidence_kit", displayName: "Confidence Kit" },
  { slug: "repeat_customers", displayName: "Repeat Customers" },
];

export const PRODUCT_EXTERNAL_ID_ROWS: NewProductExternalId[] = [
  {
    source: "amazon_child_asin",
    externalId: "B0CGB215HR",
    productSlug: "neck_cream",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0DJVYFDR2",
    productSlug: "neck_2_pack",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0GL3BB3V5",
    productSlug: "eye_gel",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0FCSKDNN7",
    productSlug: "belly_cream",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0DGG7YSMS",
    productSlug: "arm_cream",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0F21MXVY4",
    productSlug: "butt_cream",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0F7MTHK8S",
    productSlug: "sculpting_duo",
  },
  {
    source: "amazon_child_asin",
    externalId: "B0FPRNTTCM",
    productSlug: "confidence_kit",
  },
];
