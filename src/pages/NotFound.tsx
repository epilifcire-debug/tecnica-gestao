import { ErrorScreen } from "@/components/ErrorScreen";
export default function NotFound() {
  return <ErrorScreen kind="404" full={false} />;
}
