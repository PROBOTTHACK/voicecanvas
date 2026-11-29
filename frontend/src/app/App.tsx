import { EditorLayout } from "../components/editor/EditorLayout";
import { HomeScreen } from "../components/home/HomeScreen";
import { useScreen } from "../features/app/route";

/** Home or the editor, following the address (`features/app/route.ts`). */
export default function App() {
  const screen = useScreen((state) => state.screen);
  if (screen === "editor") return <EditorLayout />;
  if (screen === "home") return <HomeScreen />;
  return null;
}
