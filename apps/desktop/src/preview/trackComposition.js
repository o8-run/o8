(() => {
  const finish = () => {
    globalThis.__oper8PreviewComposition?.resolve();
    delete globalThis.__oper8PreviewComposition;
  };
  document.addEventListener(
    "compositionstart",
    () => {
      finish();
      globalThis.__oper8PreviewComposition = Promise.withResolvers();
    },
    true,
  );
  document.addEventListener("compositionend", finish, true);
  document.addEventListener("blur", finish, true);
})();
