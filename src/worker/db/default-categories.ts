import type { CategoryType } from "./schema";

/** A starter category; `icon` is a `@tabler/icons-react` component name. Children inherit the colour. */
export type DefaultCategory = {
  name: string;
  icon: string;
  colour: string;
  children?: { name: string; icon: string }[];
};

export const DEFAULT_CATEGORIES: Record<CategoryType, DefaultCategory[]> = {
  expense: [
    {
      name: "Housing",
      icon: "IconHome2",
      colour: "#1971c2",
      children: [
        { name: "Rent & mortgage", icon: "IconKey" },
        { name: "Maintenance", icon: "IconTool" },
      ],
    },
    {
      name: "Weekly Essentials",
      icon: "IconShoppingCart",
      colour: "#e8590c",
      children: [
        { name: "Fruit & Vegetables", icon: "IconPlant" },
        { name: "Meat & Seafood", icon: "IconFish" },
        { name: "Dairy & Eggs", icon: "IconFridge" },
        { name: "Bakery", icon: "IconBread" },
        { name: "Pantry & Frozen", icon: "IconBoxSeam" },
        { name: "Snacks & Drinks", icon: "IconGlassFull" },
        { name: "Household Supplies", icon: "IconWashMachine" },
        { name: "Personal Care", icon: "IconDroplet" },
      ],
    },
    {
      name: "Eating out",
      icon: "IconToolsKitchen2",
      colour: "#bc4c21",
      children: [
        { name: "Restaurants", icon: "IconToolsKitchen2" },
        { name: "Coffee & Cafés", icon: "IconCoffee" },
      ],
    },
    {
      name: "Transport",
      icon: "IconBus",
      colour: "#0c8599",
      children: [
        { name: "Public Transport", icon: "IconTrain" },
        { name: "Car", icon: "IconCar" },
        { name: "Taxi & Rideshare", icon: "IconCar" },
      ],
    },
    {
      name: "Bills & Utilities",
      icon: "IconReceipt2",
      colour: "#5f3dc4",
      children: [
        { name: "Home Utilities", icon: "IconFlame" },
        { name: "Phone & Internet", icon: "IconWifi" },
        { name: "Insurance", icon: "IconShieldCheck" },
      ],
    },
    { name: "Software", icon: "IconDeviceLaptop", colour: "#7048e8" },
    {
      name: "Health",
      icon: "IconFirstAidKit",
      colour: "#c2255c",
      children: [
        { name: "Medical & Dental", icon: "IconStethoscope" },
        { name: "Pharmacy", icon: "IconPill" },
      ],
    },
    {
      name: "Shopping",
      icon: "IconShirt",
      colour: "#9c36b5",
      children: [
        { name: "Clothing & Shoes", icon: "IconHanger" },
        { name: "Home & Kitchen", icon: "IconArmchair" },
        { name: "Electronics", icon: "IconDevices" },
      ],
    },
    {
      name: "Leisure",
      icon: "IconMovie",
      colour: "#f08c00",
      children: [
        { name: "Streaming", icon: "IconDeviceTv" },
        { name: "Events & Entertainment", icon: "IconTicket" },
        { name: "Hobbies & Books", icon: "IconBook" },
        { name: "Sports & Fitness", icon: "IconBarbell" },
      ],
    },
    {
      name: "Travel",
      icon: "IconPlaneTilt",
      colour: "#1098ad",
      children: [
        { name: "Flights", icon: "IconPlaneTilt" },
        { name: "Accommodation", icon: "IconBed" },
      ],
    },
    { name: "Gifts", icon: "IconGift", colour: "#e03131" },
    { name: "Other", icon: "IconTag", colour: "#868e96" },
    {
      name: "Taxes",
      icon: "IconReceipt2",
      colour: "#5f3dc4",
      children: [
        { name: "A-skat", icon: "IconReceipt2" },
        { name: "AM-bidrag", icon: "IconReceipt2" },
      ],
    },
    { name: "Payroll deductions", icon: "IconReceipt2", colour: "#5f3dc4" },
  ],
  income: [
    { name: "Salary", icon: "IconCash", colour: "#2f9e44" },
    { name: "Employer pension contribution", icon: "IconPigMoney", colour: "#099268" },
    { name: "Tax refunds", icon: "IconReceipt2", colour: "#2f9e44" },
    { name: "Bonus", icon: "IconTrophy", colour: "#66a80f" },
    { name: "Interest", icon: "IconPigMoney", colour: "#099268" },
    { name: "Gifts received", icon: "IconGift", colour: "#d6336c" },
    { name: "Other income", icon: "IconTag", colour: "#868e96" },
  ],
};
