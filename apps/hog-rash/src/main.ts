import './styles.css';
import { HogRashGame } from './game/HogRashGame';

const canvas = document.getElementById('hog-canvas') as HTMLCanvasElement | null;
if (canvas) {
  const game = new HogRashGame(canvas);
  void game.init();
}
