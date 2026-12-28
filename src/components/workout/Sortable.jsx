import { DndContext, PointerSensor, useSensor, useSensors, closestCenter } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical } from 'lucide-react'

// A vertical list whose rows are dragged by their six-dot handle.
// `ids` is the current order; `onReorder(newIds)` fires once, on drop.
export function SortableList({ ids, onReorder, children }) {
  // A few pixels of movement before a drag starts, so a tap on the handle does nothing
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  function handleDragEnd({ active, over }) {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(active.id)
    const to = ids.indexOf(over.id)
    if (from < 0 || to < 0) return
    onReorder(arrayMove(ids, from, to))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

// One row. `children` is a function that receives the drag handle to place inside the row.
// `fixed` rows (the auxiliary divider) can't be picked up but still make room for others.
export function SortableItem({ id, fixed = false, children }) {
  const {
    attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging,
  } = useSortable({ id, disabled: fixed ? { draggable: true, droppable: false } : false })

  const style = {
    // Translate only: rows have different heights and must not be stretched
    transform: CSS.Translate.toString(transform),
    transition,
    position: 'relative',
    zIndex: isDragging ? 30 : undefined,
  }

  const handle = fixed ? null : (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      // touch-action none lets a finger drag the row instead of scrolling the page
      style={{ touchAction: 'none', WebkitTouchCallout: 'none' }}
      className="flex-shrink-0 -ml-2 px-1.5 min-h-[44px] flex items-center justify-center select-none
                 text-gray-500 active:text-gray-200 cursor-grab active:cursor-grabbing"
      aria-label="Drag to reorder"
    >
      <GripVertical size={18} />
    </button>
  )

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={isDragging ? 'rounded-2xl shadow-2xl shadow-black/60 ring-1 ring-green-600/60' : ''}
    >
      {children(handle)}
    </div>
  )
}
