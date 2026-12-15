import { Link } from "react-router";
import { Button, Card } from "../components/ui";

export function MessagePage({ title, text }: { title: string; text: string }) {
  return (
    <Card className="mx-auto max-w-md text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{text}</p>
      <Link to="/" className="mt-6 inline-block">
        <Button variant="secondary">Back to home</Button>
      </Link>
    </Card>
  );
}
