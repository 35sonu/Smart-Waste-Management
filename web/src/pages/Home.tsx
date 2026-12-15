import { CalendarDays, Camera, Gift, MapPin, Route } from "lucide-react";
import { Link } from "react-router";
import { Button, Card } from "../components/ui";
import { useAuth } from "../lib/auth";

const FEATURES = [
  {
    icon: CalendarDays,
    title: "Schedule pickups",
    text: "Book one-off or recurring collections in your area's open slots.",
  },
  {
    icon: Camera,
    title: "AI sorting assistant",
    text: "Snap a photo and a MobileNetV2 model tells you which bin it goes in.",
  },
  { icon: MapPin, title: "Recycling hubs", text: "Find drop-off points near you that accept what you have." },
  {
    icon: Route,
    title: "Optimised routes",
    text: "Trucks follow computed routes, with the distance saved measured on every plan.",
  },
  { icon: Gift, title: "Rewards", text: "Earn points for sorting right and recycling, then redeem them." },
];

export default function Home() {
  const { user } = useAuth();
  return (
    <div className="space-y-12">
      <section className="rounded-3xl bg-gradient-to-br from-eco-600 to-eco-900 px-8 py-14 text-white">
        <h1 className="max-w-2xl text-4xl font-bold leading-tight">
          Cleaner cities start with smarter waste collection.
        </h1>
        <p className="mt-4 max-w-xl text-eco-100">
          WasteWise connects households, collection crews and city teams: schedule pickups, sort correctly with AI, and
          plan efficient truck routes.
        </p>
        <div className="mt-8 flex gap-3">
          {user ? (
            <Link to="/sort">
              <Button variant="secondary">Scan an item</Button>
            </Link>
          ) : (
            <>
              <Link to="/register">
                <Button variant="secondary">Get started</Button>
              </Link>
              <Link to="/login">
                <Button className="bg-white/10 hover:bg-white/20">Sign in</Button>
              </Link>
            </>
          )}
        </div>
      </section>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <Card key={title}>
            <Icon className="h-6 w-6 text-eco-600" />
            <h2 className="mt-3 font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{text}</p>
          </Card>
        ))}
      </section>
    </div>
  );
}
