// RP-36/37: one in-memory whiteboard per room, shared by the socket handlers
// and the PDF export so both see the same board.
import { BoardStore } from './whiteboard.js';

const boards = new Map<string, BoardStore>();

export function boardStoreFor(roomId: string): BoardStore {
  let board = boards.get(roomId);
  if (!board) { board = new BoardStore(); boards.set(roomId, board); }
  return board;
}
