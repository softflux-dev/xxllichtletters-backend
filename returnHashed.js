const bcrypt = require("bcryptjs");

let password = "Qwerty123**##"

const hashPassword = async (password) => {
    return await bcrypt.hash(password, 10);
  };

hashPassword(password).then(console.log);