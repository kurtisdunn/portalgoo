/** The dashboard and its pages, with a slot for the machine view opened over them (intercepted /hosts/:id). */
export default function DashboardLayout({ children, modal }: LayoutProps<'/'>) {
  return (
    <>
      {children}
      {modal}
    </>
  )
}
