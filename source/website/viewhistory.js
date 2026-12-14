// Undo and redo for changes to how parts are shown, like hiding or making them see-through.
// It stores whole snapshots, which are small: one entry for each part.
export class ViewHistory
{
    constructor (maxSize)
    {
        this.maxSize = maxSize || 50;
        this.undoStack = [];
        this.redoStack = [];
    }

    // Call it with the state before a change.
    Push (state)
    {
        this.undoStack.push (state);
        if (this.undoStack.length > this.maxSize) {
            this.undoStack.shift ();
        }
        this.redoStack = [];
    }

    CanUndo ()
    {
        return this.undoStack.length > 0;
    }

    CanRedo ()
    {
        return this.redoStack.length > 0;
    }

    // Returns the state to restore, or null. The current state is kept for redo.
    Undo (currentState)
    {
        if (!this.CanUndo ()) {
            return null;
        }
        this.redoStack.push (currentState);
        return this.undoStack.pop ();
    }

    Redo (currentState)
    {
        if (!this.CanRedo ()) {
            return null;
        }
        this.undoStack.push (currentState);
        return this.redoStack.pop ();
    }

    Clear ()
    {
        this.undoStack = [];
        this.redoStack = [];
    }
}
