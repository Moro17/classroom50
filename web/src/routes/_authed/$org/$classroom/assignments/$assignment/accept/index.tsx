import { createFileRoute, redirect } from "@tanstack/react-router"

// Accept links shared before the segment was renamed end in `/accept`. Forward
// them, keeping the query so a protected classroom's `?k=` key survives (the
// destination route validates it).
export const Route = createFileRoute(
  "/_authed/$org/$classroom/assignments/$assignment/accept/",
)({
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/$org/$classroom/assignments/$assignment/Morosanu Project ICS",
      params,
      search,
      replace: true,
    })
  },
})
