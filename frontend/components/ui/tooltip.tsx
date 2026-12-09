"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip"
import { cn } from "cn"

// A short label shown on hover or keyboard focus, for icon buttons and other controls whose
// meaning is not written on them. One shared delay: once one tooltip opened, the next opens at once.

function TooltipProvider({ delay = 350, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} {...props} />
}

/** Wrap one control: `<Tip label="Delete"><Button …/></Tip>` */
function Tip({ label, side = "top", children, className }: { label: React.ReactNode; side?: "top" | "bottom" | "left" | "right"; children: React.ReactElement; className?: string }) {
  if (label === undefined || label === null || label === "") return children
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger render={children} />
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side={side} sideOffset={6} className="z-tooltip">
          <TooltipPrimitive.Popup
            className={cn(
              "max-w-64 rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background shadow-md transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0",
              className
            )}
          >
            {label}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

export { Tip, TooltipProvider }
