import {
  ArrowLeftRight,
  Building2,
  Car,
  ChartNoAxesColumn,
  ClipboardList,
  GraduationCap,
  Headset,
  HeartPulse,
  Landmark,
  ListChecks,
  MonitorCheck,
  QrCode,
  RadioTower,
  ScanLine,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Store,
  Ticket,
  Tickets,
  Timer,
  UserRoundCheck,
  Users,
  UsersRound,
  Flower2,
  BriefcaseBusiness,
  type LucideIcon,
} from "lucide-react";

export type Point = [LucideIcon, string, string?];
export const values: Point[] = [
  [
    Building2,
    "For Your Business",
    "Manage services, organize staff and coordinate multiple service counters from one centralized platform.",
  ],
  [
    UsersRound,
    "For Your Customers",
    "Join a queue from a mobile device, choose an available counter and stay informed without standing in line.",
  ],
];
export const steps: Point[] = [
  [
    ScanLine,
    "Scan",
    "Scan the organization’s QR code to open the service page.",
  ],
  [
    ListChecks,
    "Choose",
    "Compare estimated waits and select an available counter.",
  ],
  [
    Ticket,
    "Join",
    "Confirm your place to get a digital ticket. No account needed.",
  ],
  [
    UserRoundCheck,
    "Get Served",
    "Follow your position on your phone and go to the counter when called.",
  ],
];
export const features: Point[] = [
  [
    QrCode,
    "QR Code Queue Joining",
    "Give visitors a direct link to the right service with a QR code they can scan on arrival.",
  ],
  [
    Tickets,
    "Digital Ticketing",
    "Replace paper slips with a ticket customers can reopen in the same browser.",
  ],
  [
    Timer,
    "Estimated Waiting Times",
    "Help customers plan their time with estimates that adapt to recent service durations.",
  ],
  [
    Store,
    "Multiple Service Counters",
    "Run a separate line for each counter so visitors can compare their options.",
  ],
  [
    Users,
    "Staff Management",
    "Invite employees and assign available team members to counters.",
  ],
  [
    MonitorCheck,
    "Live Queue Tracking",
    "Keep customers informed with automatic updates to their position and ticket status.",
  ],
];
export const advanced: Point[] = [
  [
    ClipboardList,
    "Centralized Service Management",
    "Organize services, set default durations and download a QR code for each service.",
  ],
  [
    UserRoundCheck,
    "Counter Assignment and Availability",
    "See who is available and hand over a counter while keeping its waiting line intact.",
  ],
  [
    ShieldCheck,
    "Secure Role-Based Access",
    "Give staff access to their assigned counter. Reserve invitations and assignments for administrators.",
  ],
  [
    ArrowLeftRight,
    "Customer Counter Switching",
    "Let waiting customers compare estimates before joining the end of another line.",
  ],
  [
    SlidersHorizontal,
    "Queue Admission Control",
    "Pause new arrivals while your team finishes serving customers already in line.",
  ],
  [
    Ticket,
    "Flexible Digital Ticket Management",
    "Call the next ticket, recall a visitor, start and complete service or record a no-show.",
  ],
];
export const benefits: Point[] = [
  [
    UsersRound,
    "Shorter physical lines",
    "Give visitors a place in line without crowding the reception desk.",
  ],
  [
    Smartphone,
    "More freedom to wait",
    "Customers can check their place from a nearby seat or café.",
  ],
  [
    Headset,
    "Simpler staff coordination",
    "Show each employee which counter to operate and who to serve next.",
  ],
  [
    ChartNoAxesColumn,
    "Clearer counter visibility",
    "See waiting counts and spot busy counters across a service.",
  ],
];
export const industries: Point[] = [
  [Landmark, "Banks and Financial Institutions"],
  [HeartPulse, "Hospitals and Clinics"],
  [Building2, "Government Offices"],
  [GraduationCap, "Universities and Educational Institutions"],
  [ShoppingBag, "Retail and Customer Service Centers"],
  [RadioTower, "Telecommunications"],
  [BriefcaseBusiness, "Insurance Companies"],
  [Flower2, "Salons and Wellness Centers"],
  [Car, "Automotive Service Centers"],
];
export const questions = [
  [
    "What is Queue Flow?",
    "Queue Flow is a virtual queue management platform. Visitors join a line on their phone while your team coordinates services, employees and counters from a shared workspace.",
  ],
  [
    "Do customers need to download an application?",
    "No. The service link opens in a modern browser. Customers should keep browser storage enabled and return to the same browser to recover their ticket.",
  ],
  [
    "Do customers need to create an account?",
    "No. Customers can hold one active ticket per service in their browser. Only employees need to sign in.",
  ],
  [
    "How do customers join a queue?",
    "Scan the organization’s service QR code or open its link, choose an open counter and confirm. Scanning alone does not reserve a place.",
  ],
  [
    "Can a business manage multiple counters?",
    "Yes. Each service can have several counters, each with a separate waiting line and an assigned employee.",
  ],
  [
    "How are waiting times calculated?",
    "Queue Flow considers the people ahead, the current ticket and recent service and response times. It starts with the service’s configured duration until enough visits are complete. Estimates may change.",
  ],
  [
    "Can customers switch counters?",
    "Yes, while waiting. Switching moves the ticket to the end of another available line for the same service. Customers give up their previous position.",
  ],
  [
    "How are staff accounts managed?",
    "Administrators invite staff using a work email, manage access and assign counters. Employees change their temporary password at first sign-in.",
  ],
];
